import {randomUUID} from 'node:crypto';

import type {BoxPty, BoxPtyOptions} from './provider.ts';

/** Asks the toolbox to report a shell's end as a control message instead of only closing the socket. */
const EXIT_CONTROL = 'X-Daytona-Pty-Exit-Control';
/** Daytona closes a socket that's been quiet this long, so a terminal left open sends pings more often than that. */
const KEEPALIVE_MS = 20_000;

/** The few parts of a WebSocket used here: Node's global one, or a fake in tests. */
export interface PtySocket {
  binaryType: string;
  readonly readyState: number;
  send(data: Uint8Array | string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((e: {data: unknown}) => void) | null;
  onerror: (() => void) | null;
  onclose: ((e: {code: number; reason: string}) => void) | null;
}

export type PtySocketFactory = (
  url: string,
  init: {protocols: string[]; headers: Record<string, string>},
) => PtySocket;

const OPEN = 1;

const nodeSocket: PtySocketFactory = (url, init) =>
  // Node's WebSocket (undici) takes request headers, which the toolbox wants its key in.
  new WebSocket(url, init as never) as unknown as PtySocket;

/** base64url without padding, as the toolbox reads the environment from a subprotocol token. */
const token = (value: string) =>
  Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

interface Control {
  type?: string;
  status?: string;
  exitCode?: number;
  error?: string;
}

function control(data: string): Control | null {
  if (!data.startsWith('{')) return null;

  try {
    const msg = JSON.parse(data) as Control;

    return msg.type === 'control' ? msg : null;
  } catch {
    return null;
  }
}

/**
 * A shell on a Daytona box through its toolbox: one socket creates the session and carries its output and the keys
 * typed, resizing and ending go over REST. The session id is ours, so a later reconnect could find it again.
 */
export async function openDaytonaPty(
  toolbox: string,
  headers: Record<string, string>,
  opts: BoxPtyOptions,
  rest: (path: string, init: RequestInit) => Promise<unknown>,
  socket: PtySocketFactory = nodeSocket,
): Promise<BoxPty> {
  const id = `loop-${randomUUID()}`;
  const query = new URLSearchParams({
    id,
    cols: String(opts.cols),
    rows: String(opts.rows),
    cwd: opts.cwd,
  });

  const protocols = [EXIT_CONTROL];
  if (opts.env && Object.keys(opts.env).length)
    protocols.unshift(`X-Daytona-Pty-Envs~${token(JSON.stringify(opts.env))}`);

  const ws = socket(
    `${toolbox.replace(/^http/, 'ws')}/process/pty/create-connect?${query}`,
    {protocols, headers},
  );

  ws.binaryType = 'arraybuffer';
  const decoder = new TextDecoder();
  let killed = false;
  let ended = false;
  let ping: NodeJS.Timeout | undefined;

  const end = (code: number) => {
    clearInterval(ping);
    if (ended || killed) return;
    ended = true;
    opts.onExit(code);
  };

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error("The machine's shell didn't answer in time."));
    }, 15_000);

    let connected = false;

    ws.onopen = () => {
      // An empty frame keeps the proxy in front of the toolbox from closing an idle socket.
      ping = setInterval(() => {
        if (ws.readyState === OPEN) {
          try {
            ws.send(new Uint8Array(0));
          } catch {
            // Socket closed between readyState check and send.
          }
        }
      }, KEEPALIVE_MS);

      ping.unref?.();
    };

    ws.onmessage = e => {
      if (typeof e.data === 'string') {
        const msg = control(e.data);

        if (msg) {
          if (msg.status === 'connected' && !connected) {
            connected = true;
            clearTimeout(timer);
            resolve();
          } else if (msg.status === 'exited') end(msg.exitCode ?? 0);
          else if (msg.status === 'error') {
            clearTimeout(timer);
            clearInterval(ping);
            ws.close();
            reject(
              new Error(msg.error || "The machine's shell couldn't start."),
            );
          }

          return;
        }

        opts.onData(e.data);

        return;
      }

      const bytes =
        e.data instanceof ArrayBuffer
          ? new Uint8Array(e.data)
          : ArrayBuffer.isView(e.data)
            ? new Uint8Array(
                e.data.buffer,
                e.data.byteOffset,
                e.data.byteLength,
              )
            : null;

      if (bytes) opts.onData(decoder.decode(bytes, {stream: true}));
    };

    ws.onerror = () => {
      if (connected) return;
      clearTimeout(timer);
      clearInterval(ping);
      reject(new Error("Couldn't reach the machine's shell."));
    };

    ws.onclose = e => {
      clearTimeout(timer);
      clearInterval(ping);

      if (!connected) {
        reject(new Error(`The machine refused the shell (${e.code}).`));

        return;
      }

      let code = e.code === 1000 ? 0 : -1;

      try {
        const parsed = JSON.parse(e.reason) as {exitCode?: number};
        if (typeof parsed.exitCode === 'number') code = parsed.exitCode;
      } catch {
        // No structured reason: the connection itself was lost.
      }

      end(code);
    };
  });

  const encoder = new TextEncoder();

  return {
    write(data) {
      if (!ended && ws.readyState === OPEN) ws.send(encoder.encode(data));
    },
    resize(cols, rows) {
      if (ended) return;
      void rest(`/process/pty/${id}/resize`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({cols, rows}),
      }).catch(() => undefined);
    },
    kill() {
      if (killed) return;
      killed = true;
      clearInterval(ping);
      void rest(`/process/pty/${id}`, {method: 'DELETE'}).catch(
        () => undefined,
      );

      ws.close();
    },
  };
}
