import {latestObservation} from '@n8n-loop/core';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';

type MemoryHandlers = Pick<
  Handlers,
  | 'memoryFind'
  | 'memoryScopes'
  | 'memoryProposals'
  | 'memoryApprove'
  | 'memoryReject'
  | 'memoryApply'
  | 'memoryHistory'
  | 'memoryRevert'
  | 'memoryThreadNotes'
  | 'memoryCleanup'
>;

/** Long-term memory as the Memory view sees it. Every change made here is the user's own. */
export function memoryHandlers(ctx: AppContext): MemoryHandlers {
  const {memory} = ctx;
  // Each thread's latest notes by its file's version; the text is all that's kept, not the history.
  const notes = new Map<string, {version: number; text: string | null}>();

  return {
    memoryFind: query => memory.find(query),
    memoryScopes: () => memory.scopes(),
    memoryProposals: scopes => memory.proposals(scopes),
    memoryApprove: async (id, revised) => {
      const entry = await memory.approve(id, 'user', revised);
      ctx.memoryWatch.feedback(id, true, entry?.id);

      return entry;
    },
    memoryReject: async id => {
      await memory.reject(id);
      // Memory watch learns from it: the text isn't suggested again, and a source rejected often is paused.
      ctx.memoryWatch.feedback(id, false);
    },
    memoryApply: async (scope, change, source) => {
      // Removing an entry by hand says it shouldn't have been learned: memory watch won't suggest it again.
      const removed =
        change.kind === 'remove' ? await memory.get(change.entryId) : undefined;

      const entry = await memory.apply(
        scope,
        change,
        'user',
        undefined,
        source,
      );

      if (removed) ctx.memoryWatch.removedByUser(removed);

      return entry;
    },
    memoryHistory: id => memory.history(id),
    memoryRevert: (id, version) => memory.revert(id, version, 'user'),
    memoryCleanup: projectId => ctx.memoryWatch.cleanup(projectId),
    memoryThreadNotes: threadId => {
      // Saved after each observation, so the file is current enough for a view.
      if (!ctx.store.threads.some(t => t.id === threadId)) return null;
      // Held when the thread is open; otherwise read from the file once per version of it.
      const version = ctx.store.threadVersion(threadId);
      const hit = notes.get(threadId);
      if (hit?.version === version && !ctx.threads.running(threadId))
        return hit.text;
      const text =
        latestObservation(ctx.threads.peekHistory(threadId))?.observation
          .observations ?? null;

      if (notes.size >= 50) notes.delete(notes.keys().next().value!);
      notes.set(threadId, {version, text});

      return text;
    },
  };
}
