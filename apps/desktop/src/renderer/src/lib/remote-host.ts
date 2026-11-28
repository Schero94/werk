import type {N8nLoopApi} from '@n8n-loop/protocol/host-api/ipc';
import {
  invokeChannels,
  pushChannels,
} from '@n8n-loop/protocol/host-api/ipc-channels';
import {
  API_VERSION_HEADER,
  decodeWire,
  encodeWire,
  HOST_API_VERSION,
  OUTDATED_CLIENT_MESSAGE,
} from '@n8n-loop/protocol/host-api/wire';
import {
  type WorkspaceChanges,
  type WorkspaceUpdate,
  workspaceClient,
} from '@n8n-loop/protocol/host-api/workspace-delta';

type Listener = (payload: unknown) => void;

export interface RemoteHostOptions {
  /** The host's address, e.g. `http://n8n-loop.tailnet:4317`; empty for the page's own origin. */
  base: string;
  /** This device's token from pairing. */
  token: string;
  /** The host no longer knows the token (revoked, or its data was reset). */
  onUnauthorized: () => void;
  /** The host no longer serves this version of the app; it has to be updated (or the page reloaded) first. */
  onOutdated?: (message: string) => void;
  /** The event stream reconnected after a drop, so callers can resync any active state. */
  onReconnect?: () => void;
}

/** Longest wait between attempts to reopen the event stream. */
const MAX_RETRY_MS = 15_000;

/** If the event stream sends zero bytes for this long (server pings every 25s), assume a half-open socket and reconnect. */
const SSE_STALL_MS = 60_000;

/**
 * The host API over HTTP to a cloud host: each call is a `POST /api/call`, and pushes arrive on one server-sent event
 * stream that reopens itself when it drops. Missed thread events are fetched by the transcript with
 * `threadEventsSince` once it sees a gap or on reconnect; the workspace comes as changes, and on reconnect only those
 * missed are fetched.
 */
export function remoteHost({
  base,
  token,
  onUnauthorized,
  onOutdated,
  onReconnect,
}: RemoteHostOptions): N8nLoopApi {
  const auth = {
    authorization: `Bearer ${token}`,
    [API_VERSION_HEADER]: String(HOST_API_VERSION),
  };

  const outdated = () => {
    onOutdated?.(OUTDATED_CLIENT_MESSAGE);

    return new Error(OUTDATED_CLIENT_MESSAGE);
  };

  const listeners = new Map<string, Set<Listener>>();

  const emit = (name: string, payload: unknown) => {
    for (const listener of listeners.get(name) ?? []) {
      try {
        listener(payload);
      } catch (err) {
        console.error(`A ${name} listener failed:`, err);
      }
    }
  };

  const call = async (name: string, args: unknown[]): Promise<unknown> => {
    // JSON sends an absent trailing argument as null, which the host's contract rejects: leave it off.
    const sent = args.slice(0, args.findLastIndex(a => a !== undefined) + 1);
    const res = await fetch(`${base}/api/call`, {
      method: 'POST',
      headers: {...auth, 'content-type': 'application/json'},
      body: JSON.stringify({name, args: encodeWire(sent)}),
    });

    if (res.status === 401) {
      onUnauthorized();

      return new Promise(() => {});
    }

    if (res.status === 426) throw outdated();
    if (!res.ok) throw new Error(`The host answered ${res.status}.`);
    const body = (await res.json()) as {
      ok: boolean;
      value?: unknown;
      error?: string;
    };

    if (!body.ok) throw new Error(body.error ?? 'The call failed.');

    return decodeWire(body.value) ?? undefined;
  };

  // One stream for every push, opened on load and reopened with backoff.
  const listen = async () => {
    let retry = 500;
    let wasConnected = false;

    for (;;) {
      const ac = new AbortController();
      let stallTimer: ReturnType<typeof setTimeout> | undefined;

      try {
        const res = await fetch(`${base}/api/events`, {
          headers: auth,
          signal: ac.signal,
        });

        if (res.status === 401) return onUnauthorized();
        if (res.status === 426) return void outdated();
        if (!res.ok || !res.body) throw new Error(`events: ${res.status}`);
        retry = 500;

        if (wasConnected) {
          void workspace
            .get()
            .then(ws => emit('workspaceChanged', ws))
            .catch(() => {});

          void call('getSettings', [])
            .then(s => emit('settingsChanged', s))
            .catch(() => {});

          emit('mcpChanged', undefined);
          emit('botsChanged', undefined);
          onReconnect?.();
        }

        wasConnected = true;

        const reader = res.body
          .pipeThrough(new TextDecoderStream())
          .getReader();

        let buffer = '';

        for (;;) {
          const read = reader.read();
          const stall = new Promise<never>((_, reject) => {
            stallTimer = setTimeout(() => {
              ac.abort();
              reject(new Error('SSE stream stalled'));
            }, SSE_STALL_MS);
          });

          const {value, done} = await Promise.race([read, stall]).finally(
            () => {
              clearTimeout(stallTimer);
            },
          );

          if (done) break;
          buffer += value;
          let end: number;

          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const data = frame
              .split('\n')
              .filter(line => line.startsWith('data: '))
              .map(line => line.slice(6))
              .join('\n');

            if (!data) continue;
            const {name, payload} = JSON.parse(data) as {
              name: string;
              payload: unknown;
            };

            const value = decodeWire(payload);
            // Session events come a frame at a time, as an array; listeners still get them one by one.
            if (name === 'event' && Array.isArray(value))
              for (const event of value) emit(name, event);
            else if (name === 'workspaceChanged')
              void workspace
                .received(value as WorkspaceUpdate)
                .then(ws => emit(name, ws))
                .catch(() => {});
            else emit(name, value);
          }
        }
      } catch (err) {
        console.warn('Lost the connection to the host; retrying.', err);
      } finally {
        clearTimeout(stallTimer);
      }

      await new Promise(resolve => setTimeout(resolve, retry));
      retry = Math.min(retry * 2, MAX_RETRY_MS);
    }
  };

  const workspace = workspaceClient(
    cursor =>
      call('getWorkspaceChanges', [cursor]) as Promise<WorkspaceChanges>,
  );

  void listen();

  const api: Record<string, unknown> = {
    platform: 'web',
    // A cloud host isn't on this machine: no dialogs, terminals or file paths.
    capabilities: {local: false},
    pathForFile: () => '',
  };

  for (const name of Object.keys(invokeChannels))
    api[name] = (...args: unknown[]) => call(name, args);
  api.getWorkspace = () => workspace.get();

  for (const name of Object.keys(pushChannels)) {
    api[`on${name[0]!.toUpperCase()}${name.slice(1)}`] = (
      listener: Listener,
    ) => {
      const set = listeners.get(name) ?? new Set();
      set.add(listener);
      listeners.set(name, set);

      return () => set.delete(listener);
    };
  }

  return api as unknown as N8nLoopApi;
}
