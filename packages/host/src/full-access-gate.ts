import type {Middleware} from '@n8n-werk/core';

import type {AppContext} from './app-context';
import {botForThread} from './composition/bots';

/**
 * Lets threads with Full access ("yolo") change n8n Werk itself without a card, unless the card needs something only
 * the user can give. Bots, and the threads they start, may run while nobody watches, so they keep asking.
 */
export function fullAccessGate(
  ctx: Pick<AppContext, 'bots' | 'store'>,
  projectId: string,
  threadId: string,
): Middleware {
  const forBot = () => {
    const startedBy = ctx.store.thread(threadId)?.startedBy;

    return Boolean(
      botForThread(ctx, projectId, threadId) ??
      (startedBy && ctx.bots.ofThread(startedBy)),
    );
  };

  return {
    name: 'full-access',
    gate: (call, gate) =>
      gate?.action.kind === 'app' &&
      gate.decision === 'ask' &&
      call.policy === 'yolo' &&
      !gate.needsUser &&
      !forBot()
        ? {...gate, decision: 'allow'}
        : gate,
  };
}
