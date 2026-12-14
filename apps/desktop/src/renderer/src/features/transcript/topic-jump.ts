import {host} from '@/lib/host';

import {places} from './use-transcript-scroll';

export const TOPIC_JUMP_EVENT = 'transcript:jump-topic';

interface PendingJump {
  threadId: string;
  turnIndex: number;
  at: number;
}

let pending: PendingJump | null = null;

/**
 * Jumps to a topic checkpoint's turn in `threadId`: opens the thread if it isn't active,
 * expands enough earlier turns so `data-turn={turnIndex}` mounts, and scrolls to it.
 */
export function jumpToThreadTopic(
  threadId: string,
  turnIndex: number,
  isActiveThread: boolean,
): void {
  pending = {threadId, turnIndex, at: Date.now()};
  places.set(threadId, {turn: turnIndex, offset: 48});

  if (!isActiveThread) {
    void host.openThread(threadId);
  }

  window.dispatchEvent(
    new CustomEvent(TOPIC_JUMP_EVENT, {detail: {threadId, turnIndex}}),
  );
}

/** Returns the pending turn index for `threadId` if requested recently, without clearing it yet. */
export function peekTopicJump(threadId: string | null): number | null {
  if (!threadId || !pending) return null;
  if (pending.threadId !== threadId) return null;

  if (Date.now() - pending.at > 8000) {
    pending = null;

    return null;
  }

  return pending.turnIndex;
}

/** Clears the pending jump once the transcript has scrolled to it. */
export function clearTopicJump(threadId: string, turnIndex: number): void {
  if (pending?.threadId === threadId && pending.turnIndex === turnIndex) {
    pending = null;
  }
}
