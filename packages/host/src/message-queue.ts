import {randomUUID} from 'node:crypto';

import type {CoreEvent, TurnStatus} from '@n8n-loop/protocol';
import type {QueuedMessage} from '@n8n-loop/protocol/host-api/types';

/** A message as it goes out, with its attachments already saved with the thread. */
export type OutgoingMessage = Pick<
  QueuedMessage,
  'text' | 'attachments' | 'intent'
>;

export interface MessageQueueDeps {
  running(threadId: string): boolean;
  /** A git change is waiting to run in the thread's place: messages wait for it even with the thread idle. */
  held(threadId: string): boolean;
  /** Starts a turn with the message; throws when the thread can't run one. */
  start(threadId: string, message: OutgoingMessage): void;
  /** Hands the message to the running turn; false when no turn is running. */
  steer(threadId: string, message: OutgoingMessage): boolean;
  /** Withdraws the nth message handed to the running turn; false when the turn already took it. */
  unsteer(threadId: string, index: number): boolean;
  cancel(threadId: string): void;
  onChanged(threadId: string, queued: QueuedMessage[]): void;
}

interface ThreadQueue {
  messages: QueuedMessage[];
  /** The message to send once the turn being stopped for it has ended. */
  sendNext?: string;
}

/**
 * Messages the user sent while a thread's agent was working. Each goes out as its own turn, in order, once the turn before
 * it completes; one that stopped or failed leaves the rest waiting, so the user decides what happens next. A message can
 * also steer the running turn, or stop it and go out at once.
 */
export class MessageQueue {
  private readonly threads = new Map<string, ThreadQueue>();

  constructor(private readonly deps: MessageQueueDeps) {}

  list(threadId: string): QueuedMessage[] {
    return this.threads.get(threadId)?.messages ?? [];
  }

  /**
   * Queues the message, or sends it at once when the thread is idle with nothing waiting.
   * Returns the queued message's id, or null when it went out at once.
   */
  add(threadId: string, message: OutgoingMessage): string | null {
    if (
      !this.deps.running(threadId) &&
      !this.deps.held(threadId) &&
      this.list(threadId).length === 0
    ) {
      this.deps.start(threadId, message);

      return null;
    }

    const id = randomUUID();
    this.queue(threadId).messages.push({...message, id, steering: false});

    this.changed(threadId);

    return id;
  }

  /**
   * Sends the message as the next turn, stopping the running one first. A message still waiting to steer the turn can
   * go out this way too: if the turn takes it before it stops, it's gone from the queue and nothing more is sent.
   */
  sendNow(threadId: string, id: string): void {
    const q = this.threads.get(threadId);
    const message = q?.messages.find(m => m.id === id);
    if (!q || !message || message.interrupting) return;
    if (this.deps.running(threadId)) {
      q.sendNext = id;
      message.interrupting = true;
      this.changed(threadId);
      this.deps.cancel(threadId);
    } else if (!this.deps.held(threadId)) this.send(threadId, id);
  }

  /** Sends the first waiting message once the git change that held the thread's messages has run. */
  resume(threadId: string): void {
    const next = this.list(threadId)[0];
    if (!next || this.deps.running(threadId) || this.deps.held(threadId))
      return;
    this.send(threadId, next.id);
  }

  /** Hands the message to the running turn; with no turn running, it simply goes out. */
  steer(threadId: string, id: string): void {
    const message = this.list(threadId).find(m => m.id === id);
    if (!message || message.steering) return;

    if (this.deps.held(threadId) && !this.deps.running(threadId)) return;

    if (!this.deps.running(threadId) || !this.deps.steer(threadId, message)) {
      this.sendNow(threadId, id);

      return;
    }

    message.steering = true;
    this.changed(threadId);
  }

  /** Takes back a message handed to the running turn, if the turn hasn't read it yet; it goes back to waiting. */
  unsteer(threadId: string, id: string): void {
    const steering = this.list(threadId).filter(m => m.steering);
    const index = steering.findIndex(m => m.id === id);
    if (index === -1 || !this.deps.unsteer(threadId, index)) return;
    steering[index]!.steering = false;
    this.changed(threadId);
  }

  /** Drops a waiting message; one already handed to the running turn can't be taken back. */
  remove(threadId: string, id: string): void {
    const q = this.threads.get(threadId);
    if (!q?.messages.some(m => m.id === id && !m.steering && !m.interrupting))
      return;
    q.messages = q.messages.filter(m => m.id !== id);
    if (q.sendNext === id) q.sendNext = undefined;
    this.changed(threadId);
  }

  clear(threadId: string): void {
    this.threads.delete(threadId);
  }

  onEvent(event: CoreEvent): void {
    const threadId = event.sessionId;
    const q = this.threads.get(threadId);
    if (!q) return;

    if (event.type === 'turn.steered') {
      // The session takes steered messages in the order they were handed over.
      const at = q.messages.findIndex(m => m.steering);
      if (at !== -1) q.messages.splice(at, 1);
      this.changed(threadId);
    }

    // The session reports the end of a turn just before it stops running, so the next one starts after.
    if (event.type === 'turn.finished')
      setImmediate(() => this.turnFinished(threadId, event.status));
  }

  private turnFinished(threadId: string, status: TurnStatus): void {
    const q = this.threads.get(threadId);
    if (!q) return;

    // Steered messages the turn ended before taking go back to waiting.
    for (const m of q.messages) {
      m.steering = false;
      m.interrupting = false;
    }

    const sendNext = q.sendNext;
    q.sendNext = undefined;
    const next =
      sendNext ?? (status === 'completed' ? q.messages[0]?.id : undefined);

    // A git change waiting for this turn goes first; the message follows once it has run.
    if (next && !this.deps.running(threadId) && !this.deps.held(threadId))
      this.send(threadId, next);
    else this.changed(threadId);
  }

  private send(threadId: string, id: string): void {
    const q = this.queue(threadId);
    const message = q.messages.find(m => m.id === id);
    if (!message) return;
    q.messages = q.messages.filter(m => m.id !== id);

    try {
      this.deps.start(threadId, message);
    } catch (err) {
      // It stays first in line, for the user to try again.
      q.messages.unshift(message);
      console.error("Couldn't send a queued message:", err);
    }

    this.changed(threadId);
  }

  private queue(threadId: string): ThreadQueue {
    let q = this.threads.get(threadId);

    if (!q) {
      q = {messages: []};
      this.threads.set(threadId, q);
    }

    return q;
  }

  private changed(threadId: string): void {
    this.deps.onChanged(
      threadId,
      [...this.list(threadId)].map(m => ({...m})),
    );
  }
}
