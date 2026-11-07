import {latestObservation} from '@rokura/core';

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

  return {
    memoryFind: query => memory.find(query),
    memoryScopes: () => memory.scopes(),
    memoryProposals: scopes => memory.proposals(scopes),
    memoryApprove: async (id, revised) => {
      const entry = await memory.approve(id, 'user', revised);
      ctx.memoryWatch.feedback(id, true);

      return entry;
    },
    memoryReject: async id => {
      await memory.reject(id);
      // Memory watch learns from it: the text isn't suggested again, and a source rejected often is paused.
      ctx.memoryWatch.feedback(id, false);
    },
    memoryApply: (scope, change, source) =>
      memory.apply(scope, change, 'user', undefined, source),
    memoryHistory: id => memory.history(id),
    memoryRevert: (id, version) => memory.revert(id, version, 'user'),
    memoryCleanup: projectId => ctx.memoryWatch.cleanup(projectId),
    memoryThreadNotes: threadId => {
      // Saved after each observation, so the file is current enough for a view.
      if (!ctx.store.threads.some(t => t.id === threadId)) return null;
      const {history} = ctx.store.loadThread(threadId);

      return latestObservation(history)?.observation.observations ?? null;
    },
  };
}
