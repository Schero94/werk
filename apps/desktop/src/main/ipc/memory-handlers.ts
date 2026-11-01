import {latestObservation} from '@rokura/core';

import type {AppContext} from '../app-context';
import type {Handlers} from './register';

type MemoryHandlers = Pick<
  Handlers,
  | 'memoryFind'
  | 'memoryProposals'
  | 'memoryApprove'
  | 'memoryReject'
  | 'memoryApply'
  | 'memoryHistory'
  | 'memoryRevert'
  | 'memoryThreadNotes'
>;

/** Long-term memory as the Memory view sees it. Every change made here is the user's own. */
export function memoryHandlers(ctx: AppContext): MemoryHandlers {
  const {memory} = ctx;

  return {
    memoryFind: query => memory.find(query),
    memoryProposals: scopes => memory.proposals(scopes),
    memoryApprove: (id, revised) => memory.approve(id, 'user', revised),
    memoryReject: id => memory.reject(id),
    memoryApply: (scope, change) => memory.apply(scope, change, 'user'),
    memoryHistory: id => memory.history(id),
    memoryRevert: (id, version) => memory.revert(id, version, 'user'),
    memoryThreadNotes: threadId => {
      // Saved after each observation, so the file is current enough for a view.
      if (!ctx.store.threads.some(t => t.id === threadId)) return null;
      const {history} = ctx.store.loadThread(threadId);

      return latestObservation(history)?.observation.observations ?? null;
    },
  };
}
