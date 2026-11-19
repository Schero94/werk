import {randomUUID} from 'node:crypto';

import type {ThreadPlan, ThreadStarterHost} from '@n8n-loop/core';
import type {AppProposal, ThreadPlace} from '@n8n-loop/protocol';
import {
  answerSummary,
  runDigest,
} from '@n8n-loop/protocol/host-api/automations';

import type {AppContext} from './app-context';

/** How much of a thread's last answer `check` gives the agent about one thread. */
const ANSWER_CHARS = 4000;

/**
 * Lets the agent in one thread start others: a thread in a place the user picks on the card (this thread's own by
 * default), on this thread's model, whose first turn starts without opening it. The new thread remembers which one
 * started it.
 */
export function threadStarterHost(
  ctx: AppContext,
  parentId: string,
): ThreadStarterHost {
  const {store} = ctx;

  const places = (): ThreadPlace[] => {
    const cloudReady = ctx.placements().includes('cloud');

    // The projects as clients see them: worktrees with their names and what's wrong with them.
    return store.projects
      .map(p => store.toPublicProject(p))
      .flatMap(p => {
        // The main checkout goes by its repository's default branch, e.g. "main"; a project outside git by its folder.
        const branch = p.sources.find(s => s.repo?.defaultBranch)?.repo
          ?.defaultBranch;

        const main = (placement: 'local' | 'cloud'): ThreadPlace => ({
          projectId: p.id,
          projectName: p.name,
          worktreeId: null,
          placement,
          name: branch ?? 'Project folder',
        });

        const worktrees = (placement: 'local' | 'cloud'): ThreadPlace[] =>
          p.worktrees
            .filter(w => w.placement === placement && !w.problem)
            .map(w => ({
              projectId: p.id,
              projectName: p.name,
              worktreeId: w.id,
              placement,
              name: w.name,
            }));

        return [
          ...(ctx.env.cloudOnly ? [] : [main('local'), ...worktrees('local')]),
          ...(cloudReady && p.cloud?.state === 'ready'
            ? [main('cloud'), ...worktrees('cloud')]
            : []),
        ];
      });
  };

  const own = () => store.thread(parentId);

  const children = () =>
    store.threads
      .filter(t => t.startedBy === parentId)
      .sort((a, b) => a.createdAt - b.createdAt);

  const describe = (threadId: string, full: boolean): string => {
    const t = store.thread(threadId)!;
    const status = ctx.threads.status(threadId);
    const digest = runDigest(ctx.threads.peekEvents(threadId));
    const state =
      status === 'running'
        ? 'working'
        : status === 'waiting'
          ? `waiting on the user (${digest.pending.length || 1} to answer)`
          : digest.status === 'failed'
            ? `failed${digest.error ? `: ${digest.error}` : ''}`
            : digest.status === 'cancelled'
              ? 'stopped'
              : digest.status === 'interrupted'
                ? 'cut off when the app closed'
                : 'finished';

    const head = `- ${t.title} (id ${t.id}): ${state}${t.archivedAt ? ', archived' : ''}`;
    if (!digest.answer) return head;
    if (!full) return `${head}. Last wrote: ${answerSummary(digest.answer)}`;
    const answer =
      digest.answer.length > ANSWER_CHARS
        ? `${digest.answer.slice(0, ANSWER_CHARS)}…`
        : digest.answer;

    return `${head}\n\nWhat it last wrote:\n${answer}`;
  };

  return {
    plan({title, prompt, project}): ThreadPlan {
      const parent = own();
      if (!parent) throw new Error('This thread is gone.');
      const all = places();
      if (!all.length)
        throw new Error('There is nowhere to run a new thread on this host.');

      const named = project?.trim().toLowerCase();
      const projectId = named
        ? store.projects.find(
            p => p.id === project || p.name.toLowerCase() === named,
          )?.id
        : parent.projectId;

      if (!projectId)
        throw new Error(
          `There is no project called ${project}. Projects: ${store.projects.map(p => p.name).join(', ')}.`,
        );

      const placement = parent.placement ?? 'local';
      // Where this thread works, when the new one goes to the same project; else that project's main checkout.
      const place =
        all.find(
          p =>
            p.projectId === projectId &&
            projectId === parent.projectId &&
            p.placement === placement &&
            p.worktreeId === (parent.worktreeId ?? null),
        ) ??
        all.find(p => p.projectId === projectId && p.worktreeId === null) ??
        all.find(p => p.projectId === projectId);

      if (!place)
        throw new Error('That project has nowhere to run a thread right now.');

      return {
        threadId: randomUUID(),
        title,
        prompt,
        projectId: place.projectId,
        worktreeId: place.worktreeId,
        placement: place.placement,
        places: all,
      };
    },

    start(p: Extract<AppProposal, {domain: 'thread'}>): string {
      const parent = own();
      if (!parent) throw new Error('This thread is gone.');
      if (store.thread(p.threadId))
        throw new Error('That thread has already been started.');

      const place = places().find(
        x =>
          x.projectId === p.projectId &&
          x.worktreeId === p.worktreeId &&
          x.placement === p.placement,
      );

      if (!place)
        throw new Error(
          `${p.worktreeId ? 'That worktree' : 'That project'} isn't there anymore.`,
        );

      const model = ctx.settings.modelFor(parent.modelId);

      if (!model) throw new Error('There is no model to run it on.');
      // Throws, saying why, when the project has no folder or the model has no key.
      ctx.runtime(p.projectId, null);

      const thread = store.createThread(
        p.projectId,
        p.title,
        model.id,
        p.worktreeId ?? undefined,
        p.placement,
        {id: p.threadId, startedBy: parentId},
      );

      try {
        const message = {text: p.prompt, attachments: []};
        // A git change waiting to run in its place goes first; the message waits for it.
        if (ctx.gitQueue.holds(thread.id)) ctx.queue.add(thread.id, message);
        else ctx.startTurn(thread.id, message);
      } catch (err) {
        ctx.threads.discard(thread.id);
        store.deleteThread(thread.id);
        throw err;
      }

      ctx.broadcastWorkspace();
      const where =
        place.projectId === parent.projectId
          ? place.name
          : `${place.projectName}, ${place.name}`;

      return `Started the thread "${p.title}" (id ${thread.id}) in ${where}. It works on its own and doesn't report back; check on it with action check.`;
    },

    check(threadId) {
      if (threadId) {
        const t = store.thread(threadId);
        if (!t || t.startedBy !== parentId)
          throw new Error(
            `This thread didn't start a thread with id ${threadId}.`,
          );

        return describe(threadId, true);
      }

      const started = children();
      if (!started.length) return "This thread hasn't started any threads.";

      return started.map(t => describe(t.id, false)).join('\n');
    },
  };
}
