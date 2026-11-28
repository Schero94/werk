import {RpcPeer} from '@n8n-loop/protocol/host-api/port-rpc';
import {
  API_VERSION_HEADER,
  decodeWire,
  encodeWire,
  HOST_API_VERSION,
} from '@n8n-loop/protocol/host-api/wire';
import type {WebContents} from 'electron';
import {MessageChannelMain} from 'electron';

import {HOST_PORT_CHANNEL} from '../shared/main-calls';

/**
 * Connects an Electron renderer window's `MessagePort` directly to a remote n8n Loop cloud server (`/api/call` +
 * `/api/events` SSE) when the desktop user is signed in to an account.
 *
 * From the renderer's perspective, this is identical to talking to the local `ServerProcess` over `MessagePort`:
 * every host call goes to the remote account server, and every SSE push is forwarded over the port, while desktop-only
 * calls (`MAIN_CALLS`, local terminals, native browser, account sign-out) stay in Electron main.
 */
export class RemoteAccountBridge {
  private readonly peers = new Set<{
    peer: RpcPeer;
    close: () => void;
  }>();

  private sseAbort: AbortController | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    readonly serverUrl: string,
    readonly token: string,
    private readonly onUnauthorized: () => void,
    private readonly log: (line: string) => void = line =>
      console.error(`[account-bridge] ${line}`),
  ) {
    this.startSse();
  }

  private authHeaders(): Record<string, string> {
    return {
      authorization: `Bearer ${this.token}`,
      [API_VERSION_HEADER]: String(HOST_API_VERSION),
    };
  }

  /** Gives a window its own `MessagePort` to the remote account server. */
  connect(contents: WebContents): void {
    if (this.stopped || contents.isDestroyed()) return;
    const {port1, port2} = new MessageChannelMain();

    const peer = new RpcPeer(
      {post: message => port1.postMessage(message)},
      (name, args) => this.callRemote(name, args),
    );

    const entry = {
      peer,
      close: () => {
        peer.close();
        port1.close();
      },
    };

    port1.on('message', e => peer.receive(e.data));
    port1.on('close', () => {
      peer.close();
      this.peers.delete(entry);
    });

    port1.start();
    this.peers.add(entry);
    contents.postMessage(HOST_PORT_CHANNEL, null, [port2]);
  }

  /** Calls a host method on the remote account server. */
  async callRemote(name: string, args: unknown[]): Promise<unknown> {
    let end = args.length;
    while (end > 0 && args[end - 1] === undefined) end--;

    const res = await fetch(`${this.serverUrl}/api/call`, {
      method: 'POST',
      headers: {...this.authHeaders(), 'content-type': 'application/json'},
      body: JSON.stringify({name, args: encodeWire(args.slice(0, end))}),
    });

    if (res.status === 401) {
      this.onUnauthorized();
      throw new Error('Account session expired. Please sign in again.');
    }

    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      value?: unknown;
      error?: string;
    };

    if (!res.ok) {
      throw new Error(body.error || `Remote host error (${res.status}).`);
    }

    if (body.ok === false) {
      throw new Error(body.error ?? 'The call failed.');
    }

    return decodeWire(body.value) ?? undefined;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.sseAbort?.abort();
    for (const entry of this.peers) entry.close();
    this.peers.clear();
  }

  private broadcast(name: string, payload: unknown): void {
    for (const {peer} of this.peers) {
      try {
        peer.push(name, payload);
      } catch {
        // Peer closed.
      }
    }
  }

  private startSse(attempt = 0): void {
    if (this.stopped) return;
    const abort = new AbortController();
    this.sseAbort = abort;

    void (async () => {
      try {
        const res = await fetch(`${this.serverUrl}/api/events`, {
          headers: this.authHeaders(),
          signal: abort.signal,
        });

        if (res.status === 401) {
          this.onUnauthorized();

          return;
        }

        if (!res.ok || !res.body) {
          throw new Error(`SSE status ${res.status}`);
        }

        attempt = 0;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let eventName = '';
        let dataLines: string[] = [];

        const flush = () => {
          if (dataLines.length === 0) {
            eventName = '';

            return;
          }

          const raw = dataLines.join('\n');
          const name = eventName || 'message';
          eventName = '';
          dataLines = [];

          try {
            const parsed = JSON.parse(raw) as {
              name?: string;
              payload?: unknown;
            };

            if (typeof parsed.name === 'string') {
              const decoded = decodeWire(parsed.payload);

              if (parsed.name === 'event' && Array.isArray(decoded)) {
                for (const event of decoded) this.broadcast('event', event);
              } else {
                this.broadcast(parsed.name, decoded);
              }
            } else {
              this.broadcast(name, decodeWire(parsed));
            }
          } catch {
            // Ignore malformed keepalive / event frames.
          }
        };

        while (!this.stopped) {
          const {done, value} = await reader.read();
          if (done) break;
          buf += decoder.decode(value, {stream: true});

          let idx = buf.indexOf('\n');

          while (idx !== -1) {
            const line = buf.slice(0, idx).replace(/\r$/, '');
            buf = buf.slice(idx + 1);

            if (line === '') {
              flush();
            } else if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }

            idx = buf.indexOf('\n');
          }
        }
      } catch (err) {
        if (this.stopped || abort.signal.aborted) return;
        this.log(
          `SSE disconnected: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      if (this.stopped) return;
      const wait = Math.min(1000 * 2 ** Math.min(attempt, 4), 15_000);
      this.retryTimer = setTimeout(() => this.startSse(attempt + 1), wait);
    })();
  }
}
