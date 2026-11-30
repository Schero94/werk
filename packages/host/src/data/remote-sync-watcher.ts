export interface RemoteSyncWatcherOptions {
  /** Base URL of the cloud account server (e.g. `https://app.n8nloop.com`). */
  serverUrl: string;
  /** Bearer session token for the signed-in account. */
  token: string;
  /** Called (debounced) when the cloud server pushes a workspace or session change. */
  onChange: () => void;
  /** Called if the cloud server rejects the session with HTTP 401. */
  onUnauthorized?: () => void;
  /** Debounce window (ms) for coalescing bursty SSE pushes (default: 200). */
  debounceMs?: number;
  /** Initial reconnect delay (ms) after a dropped stream (default: 1000). */
  reconnectDelayMs?: number;
  /** Max reconnect delay (ms) (default: 30000). */
  maxReconnectDelayMs?: number;
  /** Optional custom fetch implementation for tests. */
  fetch?: typeof fetch;
}

/**
 * Maintains a background Server-Sent Events subscription to the cloud server's `/api/events` stream
 * so a signed-in desktop host learns about changes made from web/mobile in real time instead of polling.
 */
export class RemoteSyncWatcher {
  private stopped = false;
  private ac?: AbortController;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private debounceTimer?: ReturnType<typeof setTimeout>;
  private readonly base: string;
  private readonly debounceMs: number;
  private readonly reconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: RemoteSyncWatcherOptions) {
    this.base = options.serverUrl.replace(/\/+$/, '');
    this.debounceMs = options.debounceMs ?? 200;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 1_000;
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? 30_000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  start(): void {
    if (this.stopped) return;
    void this.loop();
  }

  stop(): void {
    this.stopped = true;
    this.ac?.abort();
    this.ac = undefined;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
  }

  private scheduleChange(): void {
    if (this.stopped || this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      if (!this.stopped) this.options.onChange();
    }, this.debounceMs);

    this.debounceTimer.unref?.();
  }

  private async loop(): Promise<void> {
    let delay = this.reconnectDelayMs;

    while (!this.stopped) {
      const ac = new AbortController();
      this.ac = ac;

      try {
        const res = await this.fetchImpl(`${this.base}/api/events`, {
          method: 'GET',
          headers: {
            authorization: `Bearer ${this.options.token}`,
            accept: 'text/event-stream',
          },
          signal: ac.signal,
        });

        if (res.status === 401) {
          this.stopped = true;
          this.options.onUnauthorized?.();

          return;
        }

        if (!res.ok || !res.body) {
          throw new Error(`SSE connect failed (${res.status})`);
        }

        // Connected cleanly: reset backoff and trigger a catch-up sync if we reconnected after a drop.
        if (delay > this.reconnectDelayMs) this.scheduleChange();
        delay = this.reconnectDelayMs;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let currentEvent = '';

        try {
          while (!this.stopped) {
            const {done, value} = await reader.read();
            if (done) break;

            buf += decoder.decode(value, {stream: true});
            let nl = buf.indexOf('\n');

            while (nl !== -1) {
              const line = buf.slice(0, nl).replace(/\r$/, '');
              buf = buf.slice(nl + 1);

              if (line.startsWith('event:')) {
                currentEvent = line.slice(6).trim();
              } else if (line === '') {
                if (
                  currentEvent === 'workspace' ||
                  currentEvent === 'event' ||
                  currentEvent === 'settings'
                ) {
                  this.scheduleChange();
                }

                currentEvent = '';
              }

              nl = buf.indexOf('\n');
            }
          }
        } finally {
          reader.releaseLock();
        }
      } catch {
        // Reconnect with exponential backoff below unless stopped.
      } finally {
        if (this.ac === ac) this.ac = undefined;
      }

      if (this.stopped) return;

      await new Promise<void>(resolve => {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = undefined;
          resolve();
        }, delay);

        this.reconnectTimer.unref?.();
      });

      delay = Math.min(delay * 2, this.maxReconnectDelayMs);
    }
  }
}
