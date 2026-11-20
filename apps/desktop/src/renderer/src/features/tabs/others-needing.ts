import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';

import {NEED_DOT} from '@/features/sidebar';

/** How urgently a thread needs you, lowest first; null when it doesn't. */
function needRank(t: ThreadSummary) {
  if (t.status === 'waiting') return 0;
  if (t.interrupted) return 1;
  if (t.unread) return 2;

  return null;
}

/**
 * The threads other than the open one that need you, most urgent first, and the colours of the most urgent one, for a
 * threads icon's dot and count. `tone` is null when none do.
 */
export function othersNeeding(
  threads: readonly ThreadSummary[],
  currentId?: string | null,
): {needing: ThreadSummary[]; tone: {ink: string; dot: string} | null} {
  const needing = threads
    .filter(t => t.id !== currentId && needRank(t) !== null)
    .sort((a, b) => (needRank(a) ?? 0) - (needRank(b) ?? 0));

  const top = needing[0];

  if (!top) return {needing, tone: null};
  if (top.status === 'waiting')
    return {needing, tone: {ink: 'text-attention-ink', dot: NEED_DOT.waiting}};
  if (top.interrupted)
    return {needing, tone: {ink: 'text-danger', dot: NEED_DOT.interrupted}};

  return {needing, tone: {ink: 'text-unread', dot: NEED_DOT.unread}};
}
