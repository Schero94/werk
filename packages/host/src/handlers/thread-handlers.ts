import {basename} from 'node:path';

import {generateThreadTitle} from '@n8n-loop/core';
import type {Attachment} from '@n8n-loop/protocol';
import {
  type AutomationsView,
  runNumber,
} from '@n8n-loop/protocol/host-api/automations';
import type {
  AttachmentInput,
  Checkout,
} from '@n8n-loop/protocol/host-api/inputs';
import type {ThreadContext} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {readCodeGuide} from '../canvas/code-guide';
import {stagePendingFile, stagePendingPage} from '../canvas/preview';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';
import type {OtherThread} from '../git/thread-commit';
import {CloudThreadGit} from '../git/thread-git/cloud';
import {LocalThreadGit} from '../git/thread-git/local';
import type {ThreadGit} from '../git/thread-git/thread-git';
import type {ThreadMeta} from '../stores/workspace-store';
import {smallThreadModel} from '../thread-model';
import {artifactsIn, RECENT_THREADS} from '../threads/artifacts';
import {
  attachmentImage,
  attachmentPreview,
  attachmentText,
  openAttachment,
  saveAttachment,
} from '../threads/attachments';
import {forkThreadData} from '../threads/fork';
import {threadAfter, threadBefore} from '../threads/sidebar-order';

type ThreadHandlers = Pick<
  Handlers,
  | 'newThread'
  | 'openThread'
  | 'renameThread'
  | 'deleteThread'
  | 'forkThread'
  | 'archiveThreads'
  | 'getSession'
  | 'threadEventsSince'
  | 'send'
  | 'sendMessage'
  | 'queueMessage'
  | 'queuedMessage'
  | 'sendToThread'
  | 'messageThread'
  | 'markThreadsRead'
  | 'attachmentPreview'
  | 'attachmentImage'
  | 'openAttachment'
  | 'stagePendingPage'
  | 'stagePendingFile'
  | 'attachmentText'
  | 'getThreadContext'
  | 'getAgentTranscript'
  | 'getCodeGuide'
  | 'listProjectArtifacts'
  | 'getFileDiff'
  | 'getFileDiffs'
  | 'getGitState'
  | 'commitChanges'
  | 'getSharedChanges'
  | 'stageForAgent'
  | 'pushChanges'
  | 'pullChanges'
  | 'discardChanges'
  | 'getBranchLog'
  | 'getStagedChanges'
  | 'getUnstagedChanges'
  | 'stagePaths'
  | 'unstagePaths'
  | 'commitStaged'
>;

export function threadHandlers(ctx: AppContext): ThreadHandlers {
  const {settings, store} = ctx;

  return {
    newThread(projectId, worktreeId, placement) {
      const project = store.project(projectId);
      if (!project) throw new Error('Project not found.');
      const worktree = worktreeId
        ? project.worktrees?.find(w => w.id === worktreeId)
        : undefined;

      if (worktreeId && !worktree) throw new Error('Worktree not found.');
      // A worktree is on one machine, so its threads run there: the place decides, not the switch.
      const where = worktree
        ? (worktree.placement ?? 'local')
        : (placement ?? (ctx.env.cloudOnly ? 'cloud' : 'local'));

      if (!ctx.placements().includes(where))
        throw new Error(
          where === 'cloud'
            ? 'Cloud threads need a cloud sandbox. Set one up in Settings.'
            : 'Threads on this host run in the cloud.',
        );
      ctx.activate(projectId, null, worktreeId ?? null, where);
    },

    openThread(id) {
      const meta = store.thread(id);
      if (!meta) throw new Error('Thread not found.');
      ctx.activate(meta.projectId, id);
    },

    renameThread(id, title) {
      const trimmed = title.trim();
      if (trimmed) store.updateThread(id, {title: trimmed});
      ctx.broadcastWorkspace();
    },

    deleteThread(id) {
      const meta = store.thread(id);
      if (!meta) return;
      const wasActive = store.activeThreadId === id;
      ctx.threads.discard(id);
      ctx.queue.clear(id);
      store.deleteThread(id);
      if (meta.placement === 'cloud')
        run(ctx.cloud.destroy(id, meta.cloudBoxId));
      if (wasActive)
        ctx.activate(meta.projectId, null, meta.worktreeId, meta.placement);
      else ctx.broadcastWorkspace();
    },

    forkThread(id, turns) {
      const meta = store.thread(id);
      if (!meta) throw new Error('Thread not found.');
      const source = ctx.threads.data(id);
      const fork = store.forkThread(
        id,
        turns,
        forkId => forkThreadData(source, turns, forkId),
        runForkTitle(ctx.automations.view(), meta),
      );

      ctx.activate(fork.projectId, fork.id);
    },

    archiveThreads(ids, archived) {
      const now = Date.now();
      let leftActive: ThreadMeta | null = null;

      for (const id of ids) {
        const meta = store.thread(id);
        if (!meta) continue;

        if (archived) {
          if (ctx.threads.status(id) !== 'idle')
            run(ctx.threads.session(id).handle({type: 'session.cancel'}));
          ctx.threads.stopJobs(id);
          if (store.activeThreadId === id) leftActive = meta;
        }

        store.updateThread(id, {archivedAt: archived ? now : undefined});
      }

      // An archived thread doesn't stay open: the one above it in its place's list opens instead, the one below when it
      // was at the top, or a blank thread there when it was the only one.
      if (leftActive) {
        const next =
          threadBefore(store.threads, leftActive) ??
          threadAfter(store.threads, leftActive);

        if (next) ctx.activate(next.projectId, next.id);
        else
          ctx.activate(
            leftActive.projectId,
            null,
            leftActive.worktreeId,
            leftActive.placement,
          );
      } else ctx.broadcastWorkspace();
    },

    getSession() {
      ctx.syncFromDisk();

      return ctx.sessionInfo();
    },

    threadEventsSince(threadId, seq) {
      if (!store.threads.some(t => t.id === threadId))
        throw new Error('No such thread.');

      return ctx.threads.eventsSince(threadId, seq);
    },

    send(msg) {
      if (msg.type === 'session.message')
        throw new Error('Messages are sent with sendMessage.');
      const threadId = store.activeThreadId;
      if (!threadId) return;
      run(ctx.threads.session(threadId).handle(msg));
    },

    async sendMessage({text, attachments, intent}) {
      let threadId = store.activeThreadId;
      const created = !threadId;

      if (!threadId) {
        // A blank thread becomes real with its first message.
        const projectId = store.activeProjectId;
        if (!projectId) throw new Error('Create a project to start.');
        ctx.runtime(projectId, null);
        const title =
          text.trim() ||
          attachments
            .map(a => ('path' in a ? basename(a.path) : a.name))
            .join(', ');

        threadId = store.createThread(
          projectId,
          title,
          settings.modelFor(null)?.id,
          store.draftWorktreeId ?? undefined,
          store.draftPlacement,
        ).id;
      }

      if (ctx.threads.running(threadId))
        throw new Error('The agent is still working.');
      let saved: Attachment[];

      try {
        saved = saveAttachments(threadId, attachments);
      } catch (err) {
        if (created) {
          ctx.threads.discard(threadId);
          store.deleteThread(threadId);
        }

        throw err;
      }

      if (created) ctx.activate(store.activeProjectId, threadId);
      // A git change waiting to run in the thread's place goes first; the message waits for it.
      const message = {text, attachments: saved, ...(intent ? {intent} : {})};
      if (ctx.gitQueue.holds(threadId)) ctx.queue.add(threadId, message);
      else ctx.startTurn(threadId, message);

      if (created && text.trim()) void retitle(threadId, text);

      return true;
    },

    queueMessage({text, attachments, intent}) {
      const threadId = store.activeThreadId;
      // Only a thread with a turn running has anything to wait for, so a blank one never queues.
      if (!threadId)
        throw new Error('There is no thread to queue the message in.');
      const saved = saveAttachments(threadId, attachments);
      const id = ctx.queue.add(threadId, {
        text,
        attachments: saved,
        ...(intent ? {intent} : {}),
      });

      // What a message sent mid-turn does is the user's choice; plain queueing is the add above.
      const mode = settings.messageWhileRunning;
      if (id && mode === 'steer') ctx.queue.steer(threadId, id);
      else if (id && mode === 'interrupt') ctx.queue.sendNow(threadId, id);
    },

    queuedMessage(threadId, id, action) {
      if (!store.thread(threadId)) throw new Error('Thread not found.');
      if (action === 'send') ctx.queue.sendNow(threadId, id);
      else if (action === 'steer') ctx.queue.steer(threadId, id);
      else if (action === 'unsteer') ctx.queue.unsteer(threadId, id);
      else ctx.queue.remove(threadId, id);
    },

    sendToThread(threadId, msg) {
      if (msg.type === 'session.message')
        throw new Error('Messages are sent with messageThread.');
      if (!store.thread(threadId)) throw new Error('Thread not found.');
      run(ctx.threads.session(threadId).handle(msg));
    },

    messageThread(threadId, {text, attachments, intent}) {
      if (!store.thread(threadId)) throw new Error('Thread not found.');
      if (ctx.threads.running(threadId))
        throw new Error('The agent is still working.');
      const message = {
        text,
        attachments: saveAttachments(threadId, attachments),
        ...(intent ? {intent} : {}),
      };

      if (ctx.gitQueue.holds(threadId)) ctx.queue.add(threadId, message);
      else ctx.startTurn(threadId, message);

      return true;
    },

    markThreadsRead(ids, read) {
      for (const id of ids)
        if (store.thread(id)) store.updateThread(id, {unread: !read});
      ctx.broadcastWorkspace();
    },

    getThreadContext(threadId) {
      return threadContext(ctx, threadId);
    },

    getCodeGuide(threadId, callId) {
      if (!store.thread(threadId)) throw new Error('Thread not found.');

      return readCodeGuide(store.attachmentsDir(threadId), callId);
    },

    listProjectArtifacts(projectId, except) {
      const threads = store.threads
        .filter(
          t => t.projectId === projectId && !t.archivedAt && t.id !== except,
        )
        .toSorted((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, RECENT_THREADS);

      return threads.flatMap(t => {
        try {
          return artifactsIn(ctx.threads.peekEvents(t.id)).map(a => ({
            ...a,
            threadId: t.id,
            threadTitle: t.title,
            updatedAt: t.updatedAt,
          }));
        } catch {
          // A thread whose file can't be read just has nothing to list.
          return [];
        }
      });
    },

    getAgentTranscript(threadId, agentId) {
      if (!store.thread(threadId)) throw new Error('Thread not found.');
      const record = store.agentStore(threadId).load(agentId);
      if (!record) return null;
      // A record still marked running belongs to a turn that's no longer going: the app stopped while it worked.
      const live = ctx.threads.status(threadId) !== 'idle';
      const status =
        record.status === 'running' && !live ? 'interrupted' : record.status;

      const {id, agent, description, task, events, usage} = record;

      return {agentId: id, agent, description, task, status, events, usage};
    },

    async getGitState(threadId, paths) {
      return threadGit(threadId).state(paths);
    },

    async commitChanges(threadId, paths, message, choice = 'own') {
      return threadGit(threadId).commit(paths, message, choice);
    },

    async getSharedChanges(threadId, paths) {
      return threadGit(threadId).shared(paths);
    },

    async stageForAgent(threadId, paths, choice, others) {
      return threadGit(threadId).stage(paths, choice, others);
    },

    async pushChanges(at, paths) {
      return threadGit(at).push(paths);
    },

    async pullChanges(at, paths) {
      return threadGit(at).pull(paths);
    },

    async discardChanges(at, paths, stage) {
      return threadGit(at).discard(paths, stage);
    },

    async getBranchLog(at, base) {
      return threadGit(at).branchLog(base);
    },

    async getStagedChanges(at, paths) {
      return threadGit(at).staged(paths);
    },

    async getUnstagedChanges(at, paths) {
      return threadGit(at).unstaged(paths);
    },

    async stagePaths(at, paths) {
      return threadGit(at).stagePaths(paths);
    },

    async unstagePaths(at, paths) {
      return threadGit(at).unstagePaths(paths);
    },

    async commitStaged(at, message) {
      return threadGit(at).commitStaged(message);
    },

    async getFileDiff(at, path, stage, base) {
      // Only a thread has changes of its own to show apart from the checkout's.
      if (!stage && typeof at !== 'string')
        throw new Error('A checkout with no thread needs a stage.');

      return threadGit(at).diff(path, stage, base);
    },

    async getFileDiffs(threadId, paths) {
      return threadGit(threadId).diffs(paths);
    },

    attachmentPreview(threadId, id) {
      if (!store.thread(threadId)) return null;

      return attachmentPreview(
        store.attachmentsDir(threadId),
        id,
        ctx.env.images,
      );
    },

    async attachmentImage(threadId, id) {
      if (!store.thread(threadId)) return null;

      return attachmentImage(
        store.attachmentsDir(threadId),
        id,
        ctx.env.images,
      );
    },

    async openAttachment(threadId, id) {
      if (!store.thread(threadId)) return;
      await openAttachment(
        store.attachmentsDir(threadId),
        id,
        requireDesktop(ctx.env),
      );
    },

    stagePendingPage(html) {
      return stagePendingPage(html);
    },

    stagePendingFile(name, data) {
      return stagePendingFile(name, data);
    },

    async attachmentText(threadId, id) {
      if (!store.thread(threadId)) return null;

      return attachmentText(store.attachmentsDir(threadId), id);
    },
  };

  /**
   * Replaces a new thread's title, its first message cut short, with one a small model writes.
   * Best effort: on any failure the thread keeps the title it has.
   */
  async function retitle(threadId: string, message: string): Promise<void> {
    const before = store.thread(threadId)?.title;

    try {
      // The small model the user picked, else the thread provider's own small model.
      const small = smallThreadModel(ctx, threadId);
      if (!small) return;
      const {model, providerOptions} = small;

      const title = await generateThreadTitle({
        model,
        providerOptions,
        message,
      });

      // The user may have renamed or deleted the thread while the model worked.
      store.refresh();
      const meta = store.thread(threadId);
      if (!title || !meta || meta.title !== before) return;
      store.updateThread(threadId, {title});
      ctx.broadcastWorkspace();
    } catch (err) {
      console.error('Thread title error:', err);
    }
  }

  function saveAttachments(
    threadId: string,
    inputs: AttachmentInput[],
  ): Attachment[] {
    const dir = store.attachmentsDir(threadId);

    return inputs.map(a => saveAttachment(dir, a, ctx.env.images));
  }

  /** The threads working in the checkout, archived ones aside; with a thread, the others there. */
  function otherThreads(at: Checkout): OtherThread[] {
    const here = typeof at === 'string' ? store.thread(at) : at;
    if (!here) throw new Error('Thread not found.');
    const sameCheckout = (t: ThreadMeta) =>
      t.id !== at &&
      !t.archivedAt &&
      t.projectId === here.projectId &&
      t.worktreeId === here.worktreeId;

    return store.threads.filter(sameCheckout).map(t => ({
      id: t.id,
      title: t.title,
      edits: ctx.threads.peekEdits(t.id),
    }));
  }

  /**
   * The thread's git: in its cloud box for a cloud thread, else in the checkout it shares with other threads. A checkout
   * no thread works in yet has done nothing of its own.
   */
  function threadGit(at: Checkout): ThreadGit {
    if (typeof at !== 'string')
      return new LocalThreadGit({
        folders: store.checkoutMounts(at),
        events: () => [],
        others: () => otherThreads(at),
        locks: ctx.gitLocks,
      });
    const threadId = at;
    const meta = store.thread(threadId);
    if (meta?.placement === 'cloud')
      return new CloudThreadGit(ctx.cloud.sandbox(meta.projectId, threadId), {
        locks: ctx.gitLocks,
        projectId: meta.projectId,
      });
    if (!meta || !store.project(meta.projectId))
      throw new Error('Thread not found.');

    return new LocalThreadGit({
      folders: store.mounts(meta.projectId, threadId),
      events: () => ctx.threads.peekEvents(threadId),
      others: () => otherThreads(threadId),
      locks: ctx.gitLocks,
    });
  }
}

/** What the thread's Context page shows: what its model is sent, with prices. */
export async function threadContext(
  ctx: AppContext,
  threadId: string,
): Promise<ThreadContext> {
  if (!ctx.store.thread(threadId)) throw new Error('Thread not found.');
  const context = await ctx.threads.context(threadId);
  const models = new Set(
    context.memory.flat().flatMap(c => (c.model ? [c.model] : [])),
  );

  const memoryPricing = Object.fromEntries(
    [...models].map(id => [id, ctx.modelPricing(id)]),
  );

  return {...context, pricing: ctx.pricing(threadId), memoryPricing};
}

/** Turns can run for minutes, so the IPC call doesn't wait for them; progress arrives as events. */
function run(turn: Promise<void>): void {
  turn.catch((err: Error) => console.error('Session error:', err));
}

/** A fork of an automation's run is named "<automation> (Run <n>)", so it's clear which run it came from. */
function runForkTitle(
  view: AutomationsView,
  thread: {id: string; automationId?: string},
): string | undefined {
  const automation =
    thread.automationId &&
    view.automations.find(a => a.id === thread.automationId);

  if (!automation) return undefined;
  const n = runNumber(view.runs, automation.id, thread.id);

  return n ? `${automation.name} (Run ${n})` : automation.name;
}
