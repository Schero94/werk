import {createReadStream, existsSync, statSync} from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {extname, join, normalize, sep} from 'node:path';

import {
  type Dispatcher,
  type HostEvents,
  subscribeBatched,
} from '@n8n-loop/host';
import {pushCapability} from '@n8n-loop/protocol/host-api/capabilities';
import {
  API_VERSION_HEADER,
  decodeWire,
  encodeWire,
  HOST_API_VERSION,
  refuseClientVersion,
} from '@n8n-loop/protocol/host-api/wire';

import type {DeviceStore} from './devices';

export interface HttpOptions {
  dispatcher: Dispatcher;
  events: HostEvents;
  devices: DeviceStore;
  /** Serves the web client's files from here when set. */
  webDir?: string;
  /** How often an idle event stream gets a heartbeat, and its device is checked again. */
  heartbeatMs?: number;
}

/** Largest request body accepted: attachments travel inside calls. */
const MAX_BODY = 25 * 1024 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
};

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    [API_VERSION_HEADER]: String(HOST_API_VERSION),
  });

  res.end(text);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Request too large.');
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON.');
  }
}

const bearer = (req: IncomingMessage) =>
  /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];

/**
 * The host over plain HTTP: calls are `POST /api/call`, pushes stream as server-sent events from `GET /api/events`.
 * Every request but pairing needs a paired device's token. Clients that drop catch up with `threadEventsSince`, so the
 * stream doesn't buffer for them. TLS comes from the network in front (Tailscale, or the platform when deployed).
 */
export function createHttpServer({
  dispatcher,
  events,
  devices,
  webDir,
  heartbeatMs = 25_000,
}: HttpOptions): Server {
  const authed = (req: IncomingMessage) => {
    const device = devices.authenticate(bearer(req));
    if (!device) throw new HttpError(401, 'Pair this device first.');

    return device;
  };

  const stream = (req: IncomingMessage, res: ServerResponse) => {
    const token = bearer(req);
    authed(req);
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      [API_VERSION_HEADER]: String(HOST_API_VERSION),
    });

    res.write(': connected\n\n');

    const write = (name: string, payload: unknown) =>
      res.write(
        `data: ${JSON.stringify({name, payload: encodeWire(payload)})}\n\n`,
      );

    // Session events go out a frame at a time, as an array, rather than one message per token.
    const unsubscribe = subscribeBatched(
      events,
      {
        events: batch => write('event', batch),
        push: (name, payload) => {
          // Terminals and tabs live on the desktop; a remote client has nothing to show them in.
          if (pushCapability(name) !== 'local-only') write(name, payload);
        },
      },
      // No open-thread filter: each device may be showing a different thread, so none of them is dropped.
    );

    const beat = setInterval(() => {
      // A revoked device loses its stream at the next beat, not just its next call.
      if (!devices.authenticate(token)) return res.end();
      res.write(': beat\n\n');
    }, heartbeatMs);

    beat.unref();

    const close = () => {
      clearInterval(beat);
      unsubscribe();
    };

    req.on('close', close);
    res.on('close', close);
  };

  const api = async (
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
  ) => {
    const method = req.method ?? 'GET';

    if (method === 'GET' && path === '/api/capabilities')
      return send(res, 200, {local: false});

    if (method === 'POST' && path === '/api/pair') {
      const body = (await readJson(req)) as {code?: unknown; name?: unknown};
      const paired =
        typeof body.code === 'string' &&
        devices.pair(
          body.code,
          typeof body.name === 'string' ? body.name : 'Device',
        );

      if (!paired)
        throw new HttpError(403, 'That code is wrong or has expired.');

      return send(res, 200, paired);
    }

    // Calls and pushes are where the contract matters; a client built against an older one is told to update first.
    if (path === '/api/call' || path === '/api/events') {
      const outdated = refuseClientVersion(req.headers[API_VERSION_HEADER]);
      if (outdated) throw new HttpError(426, outdated);
    }

    if (method === 'GET' && path === '/api/events') return stream(req, res);

    authed(req);

    if (method === 'POST' && path === '/api/call') {
      const body = (await readJson(req)) as {name?: unknown; args?: unknown};
      if (typeof body.name !== 'string' || !Array.isArray(body.args))
        throw new HttpError(400, 'Expected {name, args}.');

      try {
        const value = await dispatcher.call(
          body.name,
          decodeWire(body.args) as unknown[],
          {remote: true},
        );

        return send(res, 200, {ok: true, value: encodeWire(value ?? null)});
      } catch (err) {
        // A failed call is an answer, not a transport error: the client rethrows it like Electron IPC does.
        return send(res, 200, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (method === 'GET' && path === '/api/devices')
      return send(res, 200, devices.list());

    if (method === 'POST' && path === '/api/pairings')
      return send(res, 200, devices.newPairingCode());

    const revoke = /^\/api\/devices\/([0-9a-f]+)$/.exec(path);

    if (method === 'DELETE' && revoke) {
      if (!devices.revoke(revoke[1]!))
        throw new HttpError(404, 'No such device.');

      return send(res, 200, {ok: true});
    }

    throw new HttpError(404, 'Not found.');
  };

  const files = (res: ServerResponse, path: string) => {
    if (!webDir) throw new HttpError(404, 'Not found.');
    const wanted = normalize(join(webDir, decodeURIComponent(path)));
    if (wanted !== webDir && !wanted.startsWith(webDir + sep))
      throw new HttpError(404, 'Not found.');
    // The client routes itself, so unknown paths get its page (`web.html` as the desktop app's web build names it).
    const page = ['index.html', 'web.html']
      .map(name => join(webDir, name))
      .find(p => existsSync(p));

    const file =
      existsSync(wanted) && statSync(wanted).isFile() ? wanted : page;

    if (!file) throw new HttpError(404, 'Not found.');

    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    });

    createReadStream(file).pipe(res);
  };

  return createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://host').pathname;
    const handle = path.startsWith('/api/')
      ? api(req, res, path)
      : (async () => files(res, path))();

    handle.catch((err: unknown) => {
      if (res.headersSent) return res.end();
      if (err instanceof HttpError)
        return send(res, err.status, {error: err.message});
      console.error(`${req.method} ${path} failed:`, err);
      send(res, 500, {error: 'Something went wrong on the server.'});
    });
  });
}
