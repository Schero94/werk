import {existsSync, readFileSync} from 'node:fs';
import {basename, join, relative} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';

import {generateThreadTitle} from '@n8n-loop/core';
import type {Attachment, CoreEvent} from '@n8n-loop/protocol';
import {
  artifactKind,
  type ThreadArtifact,
} from '@n8n-loop/protocol/host-api/artifacts';
import {
  type AutomationsView,
  runNumber,
} from '@n8n-loop/protocol/host-api/automations';
import {
  CodeGuideInput,
  SHOW_CODE_GUIDE,
} from '@n8n-loop/protocol/host-api/code-guide';
import type {
  AttachmentInput,
  Checkout,
} from '@n8n-loop/protocol/host-api/inputs';
import {previewPages} from '@n8n-loop/protocol/host-api/preview';
import type {
  BranchLog,
  ChangeStage,
  FileDiff,
  GitState,
  ThreadContext,
} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {
  attachmentImage,
  attachmentPreview,
  attachmentText,
  openAttachment,
  saveAttachment,
} from '../attachments';
import {CloudGit} from '../cloud-git';
import {readCodeGuide} from '../code-guide';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';
import {forkThreadData} from '../fork';
import {
  currentBranch,
  defaultBranch,
  git,
  hasUpstream,
  isRepo,
  localRepos,
} from '../git';
import {locateFile} from '../locate-file';
import {mapLimit} from '../map-limit';
import {stagePendingFile, stagePendingPage} from '../preview';
import type {ThreadMeta} from '../stores/workspace-store';
import {
  branchLines,
  commitFiles,
  discardFiles,
  headAndIndex,
  headTexts,
  indexedFiles,
  type OtherThread,
  otherStaged,
  othersOnly,
  ownFileText,
  plan,
  serially,
  sharedFiles,
  stage,
  stageFiles,
  textNumstat,
  unstageFiles,
  workingFiles,
} from '../thread-commit';
import {smallThreadModel} from '../thread-model';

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
        ctx.activate(
          meta.projectId,
          null,
          meta.worktreeId ?? null,
          meta.placement ?? 'local',
        );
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
            leftActive.worktreeId ?? null,
            leftActive.placement ?? 'local',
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
      const cloud = cloudGit(threadId);
      if (cloud) return cloud.state(paths);

      return threadGitState(threadId, threadFolders(threadId), paths);
    },

    async commitChanges(threadId, paths, message, choice = 'own') {
      const cloud = cloudGit(threadId);
      if (cloud) return cloud.commit(paths, message);
      const folders = threadFolders(threadId);
      const byRoot = plan(
        folders,
        paths,
        await shared(threadId, folders, paths),
        choice,
      );

      let committed = false;

      for (const [root, files] of byRoot) {
        if (!(await isRepo(root))) continue;
        if (await serially(root, () => commitFiles(root, files, message)))
          committed = true;
      }

      if (!committed) throw new Error('There is nothing to commit.');

      return threadGitState(threadId, folders, paths);
    },

    async getSharedChanges(threadId, paths) {
      if (cloudGit(threadId)) return [];
      const folders = threadFolders(threadId);

      return (await shared(threadId, folders, paths)).map(
        ({path, threads, separable}) => ({
          path,
          threads,
          separable,
        }),
      );
    },

    async stageForAgent(threadId, paths, choice, others) {
      const cloud = cloudGit(threadId);
      if (cloud) return cloud.stage(paths);
      const folders = threadFolders(threadId);
      const byRoot = plan(
        folders,
        paths,
        await shared(threadId, folders, paths),
        choice,
      );

      const repos: [string, Parameters<typeof stageFiles>[1]][] = [];
      for (const [root, files] of byRoot)
        if (await isRepo(root)) repos.push([root, files]);

      // Ask before anything is staged, so going back leaves the index as it was.
      if (!others) {
        const extra = (
          await Promise.all(
            repos.map(([root, files]) => otherStaged(root, files)),
          )
        ).flat();

        if (extra.length) return {staged: [], otherStaged: [...new Set(extra)]};
      }

      const staged: string[] = [];

      for (const [root, files] of repos) {
        staged.push(
          ...(await serially(root, () => stageFiles(root, files, others))),
        );
      }

      if (staged.length === 0) throw new Error('There is nothing to commit.');

      return {staged, otherStaged: []};
    },

    async pushChanges(at, paths) {
      const cloud = cloudGit(at);
      if (cloud) return cloud.push(paths);
      const folders = threadFolders(at);

      for (const f of folders) {
        if (!(await isRepo(f.path)) || (await unpushed(f.path)) === 0) continue;

        if (await hasUpstream(f.path)) await git(f.path, ['push']);
        else {
          const remote = (await git(f.path, ['remote'])).split('\n')[0]?.trim();
          if (!remote) throw new Error(`${f.name} has no remote to push to.`);
          await git(f.path, ['push', '-u', remote, 'HEAD']);
        }
      }

      return threadGitState(at, folders, paths);
    },

    async pullChanges(at, paths) {
      if (cloudGit(at))
        throw new Error("Pulling isn't available for cloud threads yet.");
      const folders = threadFolders(at);

      for (const f of folders) {
        if (!(await isRepo(f.path)) || !(await hasUpstream(f.path))) continue;
        const ahead = await git(f.path, ['rev-list', '--count', '@{u}..HEAD']);

        if (Number(ahead.trim()) === 0) {
          await git(f.path, ['pull', '--ff-only']);
          continue;
        }

        // Unpushed commits can't be fast-forwarded. The user's own git settings decide how to combine them; without
        // any, replay them on top of the remote's. Either way, a conflict leaves everything as it was.
        const branch = (await git(f.path, ['branch', '--show-current'])).trim();
        const keys = await git(f.path, [
          'config',
          '--name-only',
          '--get-regexp',
          '^(pull|branch)\\.',
        ]).then(
          out => out.split('\n'),
          (): string[] => [], // None set.
        );

        const configured = [
          'pull.rebase',
          'pull.ff',
          `branch.${branch}.rebase`,
        ].some(k => keys.includes(k));

        try {
          await git(f.path, [
            'pull',
            '--no-edit',
            ...(configured ? [] : ['--rebase']),
          ]);
        } catch (err) {
          const abort = (what: string) =>
            git(f.path, [what, '--abort']).then(
              () => true,
              () => false,
            );

          // Neither started, e.g. uncommitted changes or pull.ff=only: git's own message says why.
          const stopped = (await abort('rebase')) || (await abort('merge'));

          if (!stopped) throw err;
          throw new Error(
            `Your commits in ${f.name} conflict with the remote's. Nothing was changed; pull in a terminal to resolve it.`,
          );
        }
      }

      return threadGitState(at, folders, paths);
    },

    async discardChanges(at, paths) {
      if (cloudGit(at))
        throw new Error("Discarding changes isn't available in the cloud yet.");
      const folders = threadFolders(at);
      // Discarding a file other threads changed too would lose their work.
      const skipped = (await shared(at, folders, paths)).map(s => s.path);
      const rest = paths.filter(p => !skipped.includes(p));

      for (const [root, files] of plan(folders, rest, [], 'all')) {
        // Outside git there is nothing to go back to.
        if (!(await isRepo(root))) {
          skipped.push(...files.map(f => f.path));
          continue;
        }

        const changed = await changedFiles(root);
        const rels = files.map(f => f.rel).filter(rel => changed?.has(rel));
        if (rels.length) await serially(root, () => discardFiles(root, rels));
      }

      return skipped;
    },

    async getBranchLog(at, base) {
      if (cloudGit(at)) return null;

      // shortcut: only the first repository's branch; a thread over several repositories shows one.
      for (const f of threadFolders(at))
        if (await isRepo(f.path)) return branchLog(f.path, base);

      return null;
    },

    getStagedChanges: (at, paths) => checkoutFiles(at, paths, indexedFiles),

    getUnstagedChanges: (at, paths) => checkoutFiles(at, paths, workingFiles),

    async stagePaths(at, paths) {
      for (const [root, files] of indexPlan(at, paths))
        await serially(root, () =>
          stage(
            root,
            files.map(rel => ({path: rel, rel, content: null})),
          ),
        );
    },

    async unstagePaths(at, paths) {
      for (const [root, files] of indexPlan(at, paths))
        await serially(root, () => unstageFiles(root, files));
    },

    async commitStaged(at, message) {
      if (cloudGit(at))
        throw new Error("Committing isn't available in the cloud yet.");
      let committed = false;

      for (const f of threadFolders(at)) {
        if (!(await isRepo(f.path))) continue;
        const files = await indexedFiles(f.path);
        if (files.length === 0) continue;
        await serially(f.path, () =>
          git(f.path, ['commit', '-q', '-m', message]),
        );

        committed = true;
      }

      if (!committed) throw new Error('Nothing is staged to commit.');
    },

    async getFileDiff(at, path, stage) {
      const cloud = cloudGit(at);
      if (cloud) return cloud.diff(path);
      const folders = threadFolders(at);
      if (stage) return stageDiff(folders, path, stage);
      // Only a thread has changes of its own to show apart from the checkout's.
      if (typeof at !== 'string')
        throw new Error('A checkout with no thread needs a stage.');

      return localDiff(
        at,
        path,
        folders,
        () => otherThreads(at),
        await atHead(folders, [path]),
      );
    },

    async getFileDiffs(threadId, paths) {
      const asError = (err: unknown) => ({
        error: err instanceof Error ? err.message : String(err),
      });

      const cloud = cloudGit(threadId);
      // A few at a time: each runs git in the cloud box, and a thread can touch hundreds of files.
      if (cloud)
        return mapLimit(paths, DIFF_CONCURRENCY, path =>
          cloud.diff(path).catch(asError),
        );
      const folders = threadFolders(threadId);
      const head = await atHead(folders, paths);
      let others: OtherThread[] | undefined;
      const lazyOthers = () => (others ??= otherThreads(threadId));

      // Still a few at a time: a file other threads edited too runs git on its own to count its lines.
      return mapLimit(paths, DIFF_CONCURRENCY, async path => {
        // A turn of the event loop per file: git has answered already, so nothing else would let the host, which
        // shares Electron's main process, answer anyone else during thousands of files.
        await nextTurn();

        return localDiff(threadId, path, folders, lazyOthers, head).catch(
          asError,
        );
      });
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

  /** The checkout's staged change to a file (HEAD to the index) or the rest of it (the index to disk), as git shows them. */
  async function stageDiff(
    folders: Folder[],
    path: string,
    stage: ChangeStage,
  ): Promise<FileDiff> {
    const file = locateFile(folders, path);
    if (!file) throw new Error(`${path} is outside the project's folders.`);
    const [head, index] = await headAndIndex(file.root, file.absolute);
    const onDisk = () =>
      existsSync(file.absolute) ? readFileSync(file.absolute, 'utf8') : '';

    const [original, modified] =
      stage === 'staged' ? [head, index] : [index, onDisk()];

    return {original, modified, ...(await textNumstat(original, modified))};
  }

  /** A local thread's file diff against HEAD; see getFileDiff. */
  async function localDiff(
    threadId: string,
    path: string,
    folders: Folder[],
    others: () => OtherThread[],
    head: AtHead,
  ): Promise<FileDiff> {
    const file = locateFile(folders, path);
    if (!file) throw new Error(`${path} is outside the project's folders.`);
    const modified = existsSync(file.absolute)
      ? readFileSync(file.absolute, 'utf8')
      : '';

    // "" when git doesn't know the file.
    const original = head.texts.get(file.absolute) ?? '';

    // When other threads edited the file too, show only this thread's part of it, if it can be told apart.
    if (modified !== '') {
      const own = ownFileText(
        folders,
        file.absolute,
        original,
        ctx.threads.peekEvents(threadId),
        others(),
      );

      if (own !== null && own !== modified) {
        return {
          original,
          modified: own,
          ...(await textNumstat(original, own)),
          othersExcluded: true,
        };
      }
    }

    return {
      original,
      modified,
      ...lineCounts(original, modified, head.counts.get(file.absolute)),
    };
  }

  /**
   * Replaces a new thread's title, its first message cut short, with one a small model writes.
   * Best effort: on any failure the thread keeps the title it has.
   */
  async function retitle(threadId: string, message: string): Promise<void> {
    const before = store.thread(threadId)?.title;

    try {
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
      (t.worktreeId ?? null) === (here.worktreeId ?? null);

    return store.threads.filter(sameCheckout).map(t => ({
      id: t.id,
      title: t.title,
      edits: ctx.threads.peekEdits(t.id),
    }));
  }

  /** The thread's files that other threads working in the same checkout changed too. */
  async function shared(at: Checkout, folders: Folder[], paths: string[]) {
    return sharedFiles(folders, paths, ownEvents(at), otherThreads(at));
  }

  /** What a thread did so far; a checkout with no thread did nothing. */
  function ownEvents(at: Checkout) {
    return typeof at === 'string' ? ctx.threads.peekEvents(at) : [];
  }

  /**
   * Where the thread's files stand in git. A file whose changes are all another thread's now, after this thread's part
   * of it was committed, isn't the thread's to commit any more, so it isn't listed.
   */
  async function threadGitState(
    at: Checkout,
    folders: Folder[],
    paths: string[],
  ): Promise<GitState> {
    const state = await gitState(folders, paths);
    const theirs = await othersOnly(
      folders,
      state.uncommittedPaths,
      ownEvents(at),
      () => otherThreads(at),
    );

    if (theirs.size === 0) return state;

    return {
      ...state,
      uncommitted: state.uncommitted - theirs.size,
      uncommittedPaths: state.uncommittedPaths.filter(p => !theirs.has(p)),
    };
  }

  /** Git in the thread's box when it's a cloud thread, else undefined. */
  function cloudGit(at: Checkout): CloudGit | undefined {
    if (typeof at !== 'string') return undefined;
    const meta = store.thread(at);
    if (meta?.placement !== 'cloud') return undefined;

    return new CloudGit(ctx.cloud.sandbox(meta.projectId, at));
  }

  /** The files each folder's repository should stage or unstage, relative to the folder. */
  function indexPlan(at: Checkout, paths: string[]): Map<string, string[]> {
    if (cloudGit(at))
      throw new Error("Staging isn't available in the cloud yet.");
    const folders = threadFolders(at);
    const byRoot = new Map<string, string[]>();

    for (const p of paths) {
      const file = locateFile(folders, p);
      if (!file) continue;
      const rel = relative(file.root, file.absolute).split('\\').join('/');
      byRoot.set(file.root, [...(byRoot.get(file.root) ?? []), rel]);
    }

    return byRoot;
  }

  /** What `list` finds in each of the thread's repositories, named the way the thread names its own files (`paths`). */
  async function checkoutFiles<T extends {rel: string}>(
    at: Checkout,
    paths: string[],
    list: (root: string) => Promise<T[]>,
  ): Promise<(Omit<T, 'rel'> & {path: string})[]> {
    if (cloudGit(at)) return [];
    const folders = threadFolders(at);
    const named = new Map(
      paths.flatMap(p => {
        const file = locateFile(folders, p);

        return file ? [[file.absolute, p] as const] : [];
      }),
    );

    const out: (Omit<T, 'rel'> & {path: string})[] = [];

    for (const f of folders) {
      if (!(await isRepo(f.path))) continue;

      for (const {rel, ...file} of await list(f.path)) {
        const absolute = join(f.path, rel);
        const prefix = folders.length > 1 ? `${f.name}/` : '';
        out.push({path: named.get(absolute) ?? prefix + rel, ...file});
      }
    }

    return out;
  }

  /** A thread's folders, or a checkout's when no thread works in it yet. */
  function threadFolders(at: Checkout): Folder[] {
    if (typeof at !== 'string') return store.checkoutMounts(at);
    const meta = store.thread(at);
    if (!meta || !store.project(meta.projectId))
      throw new Error('Thread not found.');

    return store.mounts(meta.projectId, at);
  }
}

interface Folder {
  name: string;
  path: string;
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

/** How many commits the log shows. */
const LOG_LIMIT = 50;

/**
 * The branch checked out in `root`, against a base, and its latest commits. Without `baseOverride`, the base is the
 * default branch as the remote has it when it can.
 */
async function branchLog(
  root: string,
  baseOverride?: string,
): Promise<BranchLog> {
  const [branch, defaultB] = await Promise.all([
    currentBranch(root),
    defaultBranch(root),
  ]);

  const remote = defaultB && `origin/${defaultB}`;

  const autoBase =
    remote && (await localRepos.remoteBranchExists(root, remote))
      ? remote
      : defaultB;

  const base = baseOverride ?? autoBase;

  // Labels only the branch and the base: `%D` would read every ref, and tools add thousands (1.5s on a large repo).
  // Before the first commit there's nothing to log.
  const [{ahead, behind}, tips, out, hasUp, upstreamCounts, lines] =
    await Promise.all([
      base ? localRepos.aheadBehind(root, base, 'HEAD') : {ahead: 0, behind: 0},
      git(root, ['rev-parse', 'HEAD', ...(base ? [base] : [])]).catch(() => ''),
      git(root, [
        'log',
        `-n${LOG_LIMIT}`,
        '--format=%H%x1f%s%x1f%an%x1f%ct%x1e',
      ]).catch(() => ''),
      hasUpstream(root),
      localRepos.aheadBehind(root, '@{u}', 'HEAD').catch(() => null),
      base ? branchLines(root, base) : null,
    ]);

  const [head, baseTip] = tips.split('\n');

  const commits = out.split('\x1e').flatMap(record => {
    const [hash, subject = '', author = '', time] = record.trim().split('\x1f');
    const refs = [
      hash === head && branch,
      hash === baseTip && base !== branch && base,
    ];

    return hash
      ? [
          {
            hash,
            subject,
            author,
            time: Number(time) || 0,
            refs: refs.filter(r => typeof r === 'string'),
          },
        ]
      : [];
  });

  return {
    branch,
    base,
    defaultBranch: defaultB,
    ahead,
    behind,
    upstream: hasUp ? upstreamCounts : null,
    lines,
    commits,
  };
}

/** Commits on HEAD its upstream lacks, or, without one, that no remote branch has. */
async function unpushed(root: string): Promise<number> {
  try {
    const range = (await hasUpstream(root))
      ? ['@{u}..HEAD']
      : ['HEAD', '--not', '--remotes'];

    return (
      Number((await git(root, ['rev-list', '--count', ...range])).trim()) || 0
    );
  } catch {
    return 0; // No commits yet.
  }
}

async function gitState(folders: Folder[], paths: string[]): Promise<GitState> {
  const located = paths.map(path => ({path, file: locateFile(folders, path)}));
  const roots = [
    ...new Set(located.flatMap(l => (l.file ? [l.file.root] : []))),
  ];

  const repos = new Map<string, boolean>();
  // One `git status` per folder, not per file: a thread can touch hundreds of files.
  const dirty = new Map<string, Set<string> | null>();

  await Promise.all(
    roots.map(async root => {
      repos.set(root, await isRepo(root));
      if (repos.get(root)) dirty.set(root, await changedFiles(root));
    }),
  );

  const uncommittedPaths = located
    .filter(({file}) => {
      if (!file) return false;
      // Outside git there is no commit to compare with, so the change stays listed.
      if (!repos.get(file.root)) return true;
      const changed = dirty.get(file.root);
      // When status failed, keep the file listed rather than hide a change.
      if (!changed) return true;

      return changed.has(
        relative(file.root, file.absolute).split('\\').join('/'),
      );
    })
    .map(l => l.path);

  let uncommitted = 0;

  for (const p of uncommittedPaths) {
    const file = locateFile(folders, p);
    if (file && repos.get(file.root)) uncommitted++;
  }

  let ahead = 0;
  let canPush = false;
  let hasRemote = false;

  for (const f of folders) {
    if (!(await isRepo(f.path))) continue;
    const remote = Boolean(
      (await git(f.path, ['remote']).catch(() => '')).trim(),
    );

    hasRemote ||= remote;
    const n = await unpushed(f.path);
    if (n === 0) continue;
    ahead += n;
    if (remote) canPush = true;
  }

  return {uncommitted, uncommittedPaths, unpushed: ahead, canPush, hasRemote};
}

/**
 * Files with uncommitted changes under a folder, relative to it, untracked ones included; null when git fails. Renames
 * list both names.
 */
async function changedFiles(root: string): Promise<Set<string> | null> {
  try {
    const prefix = (await git(root, ['rev-parse', '--show-prefix'])).trim();
    const out = await git(root, [
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=all',
      '--',
      '.',
    ]);

    const files = new Set<string>();
    const fields = out.split('\0');

    for (let i = 0; i < fields.length; i++) {
      const entry = fields[i]!;
      if (entry.length < 4) continue;
      const status = entry.slice(0, 2);
      const names = [entry.slice(3)];
      // A rename or copy is followed by its source name in its own field.
      if (status.includes('R') || status.includes('C'))
        names.push(fields[++i] ?? '');

      for (const name of names)
        if (name.startsWith(prefix)) files.add(name.slice(prefix.length));
    }

    return files;
  } catch {
    return null;
  }
}

const DIFF_CONCURRENCY = 8;

/** Turns can run for minutes, so the IPC call doesn't wait for them; progress arrives as events. */
function run(turn: Promise<void>): void {
  turn.catch((err: Error) => console.error('Session error:', err));
}

interface LineCounts {
  additions: number;
  deletions: number;
}

/** Files' text at HEAD and the lines changed since, by absolute path. */
interface AtHead {
  texts: Map<string, string>;
  counts: Map<string, LineCounts>;
}

/** Up to this many files, `git diff` names them; past it, it takes the whole folder, keeping the command line short. */
const NUMSTAT_NAMED = 100;

/**
 * The files' text at HEAD and their changed lines, with two git processes per folder: starting one blocks the host,
 * which shares Electron's main process, for a few milliseconds.
 */
async function atHead(folders: Folder[], paths: string[]): Promise<AtHead> {
  const files = paths.flatMap(path => locateFile(folders, path) ?? []);
  const roots = [...new Set(files.map(f => f.root))];
  const [texts, counts] = await Promise.all([
    headTexts(files),
    Promise.all(
      roots.map(root =>
        numstat(
          root,
          files
            .filter(f => f.root === root)
            .map(f => relative(root, f.absolute).split('\\').join('/')),
        ),
      ),
    ),
  ]);

  return {texts, counts: new Map(counts.flatMap(c => [...c]))};
}

/** Lines added and removed since HEAD in those of the files that changed, by absolute path; none outside git. */
async function numstat(
  root: string,
  rels: string[],
): Promise<Map<string, LineCounts>> {
  // Named when few: a reload of two files stays quick in a folder with thousands of other changes.
  const out = await git(root, [
    'diff',
    '--numstat',
    '--no-renames',
    '--relative',
    '-z',
    'HEAD',
    '--',
    ...(rels.length <= NUMSTAT_NAMED ? rels : ['.']),
  ]).catch(() => '');

  const counts = new Map<string, LineCounts>();

  for (const entry of out.split('\0')) {
    const [added, removed, rel] = entry.split('\t');
    // Binary files show "-".
    if (rel)
      counts.set(join(root, rel), {
        additions: Number(added) || 0,
        deletions: Number(removed) || 0,
      });
  }

  return counts;
}

/** How many of a project's most recently updated threads listProjectArtifacts reads, so the list stays quick. */
const RECENT_THREADS = 30;

/** A thread's previews and canvases by group, each at its newest version, as the renderer's collectArtifacts finds them. */
export function artifactsIn(
  events: readonly CoreEvent[],
): Omit<ThreadArtifact, 'threadId' | 'threadTitle' | 'updatedAt'>[] {
  const calls = new Map<string, {tool: string; input: unknown}>();
  const byGroup = new Map<
    string,
    Omit<ThreadArtifact, 'threadId' | 'threadTitle' | 'updatedAt'>
  >();

  for (const e of events) {
    // A call shown while it was being written starts again with its input when it runs.
    if (e.type === 'tool.started' && 'input' in e && artifactKind(e.tool))
      calls.set(e.callId, {tool: e.tool, input: e.input});
    if (e.type !== 'tool.finished' || !e.ok) continue;
    const call = calls.get(e.callId);
    if (!call) continue;
    const parsed =
      call.tool === SHOW_CODE_GUIDE
        ? CodeGuideInput.safeParse(call.input)
        : undefined;

    if (parsed && !parsed.success) continue;
    const guide = parsed?.data;
    const {title, group} = guide
      ? {title: guide.title, group: guide.group ?? guide.title}
      : previewPages(call.input);

    const prior = byGroup.get(group);
    // Delete first so the group moves to where its newest version was shown.
    byGroup.delete(group);
    byGroup.set(group, {
      group,
      title,
      kind: artifactKind(call.tool)!,
      versions: (prior?.versions ?? 0) + 1,
    });
  }

  return [...byGroup.values()].reverse();
}

const lineCount = (text: string) =>
  text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/** Lines added and removed since HEAD; a file git doesn't track is all additions, a missing one all deletions. */
function lineCounts(
  original: string,
  modified: string,
  counted: LineCounts | undefined,
): LineCounts {
  if (original === '') return {additions: lineCount(modified), deletions: 0};
  if (modified === '') return {additions: 0, deletions: lineCount(original)};

  // An unchanged file isn't in git's list.
  return counted ?? {additions: 0, deletions: 0};
}

/**
 * The thread listed before `thread` in the sidebar (newest first): the next newer one in the same place (project,
 * worktree and machine), not archived. Automation runs aren't listed there, so archiving one has nothing to move on to.
 */
export function threadBefore(
  threads: readonly ThreadMeta[],
  thread: ThreadMeta,
): ThreadMeta | undefined {
  return closest(
    listedWith(threads, thread).filter(t => t.createdAt > thread.createdAt),
    (a, b) => a.createdAt < b.createdAt,
  );
}

/** The thread listed after `thread` in the sidebar: the next older one in the same place. */
export function threadAfter(
  threads: readonly ThreadMeta[],
  thread: ThreadMeta,
): ThreadMeta | undefined {
  return closest(
    listedWith(threads, thread).filter(t => t.createdAt < thread.createdAt),
    (a, b) => a.createdAt > b.createdAt,
  );
}

/** The other threads the sidebar lists alongside `thread`; none for an automation run, which isn't listed. */
function listedWith(
  threads: readonly ThreadMeta[],
  thread: ThreadMeta,
): ThreadMeta[] {
  if (thread.automationId) return [];

  return threads.filter(
    t =>
      t.id !== thread.id &&
      !t.archivedAt &&
      !t.automationId &&
      t.projectId === thread.projectId &&
      t.worktreeId === thread.worktreeId &&
      t.placement === thread.placement,
  );
}

function closest(
  threads: ThreadMeta[],
  nearer: (a: ThreadMeta, b: ThreadMeta) => boolean,
): ThreadMeta | undefined {
  return threads.reduce<ThreadMeta | undefined>(
    (best, t) => (!best || nearer(t, best) ? t : best),
    undefined,
  );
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
