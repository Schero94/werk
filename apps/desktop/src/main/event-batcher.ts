import type {CoreEvent} from '@n8n-loop/protocol';

/** Events that arrive many times a second while a reply or a tool streams. */
const STREAMED = new Set<CoreEvent['type']>(['assistant.delta', 'tool.output']);

/** How long streamed events wait to go out together: about one frame. */
const BATCH_MS = 16;

/**
 * Sends session events to the window in batches instead of one IPC message per token. Streamed events wait up to a
 * frame; anything else of the open thread flushes what's waiting and goes at once, so order is kept and status changes
 * aren't late. Other threads' events wait for the frame too: with many agents running, their tool and approval events
 * would otherwise cut the open thread's batch short again and again.
 * Streamed events of threads the window isn't showing are dropped: the renderer ignores them, and loads the thread's
 * whole log (or fetches the gap by seq) when it's opened.
 */
export class EventBatcher {
  private pending: CoreEvent[] = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly send: (events: CoreEvent[]) => void,
    private readonly openThread: () => string | null | undefined,
  ) {}

  push(event: CoreEvent): void {
    const streamed = STREAMED.has(event.type);
    const open = event.sessionId === this.openThread();
    if (streamed && !open) return;
    this.pending.push(event);

    if (!streamed && open) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), BATCH_MS);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.pending.length) return;
    const events = this.pending;
    this.pending = [];
    this.send(events);
  }
}
