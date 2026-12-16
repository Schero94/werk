import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {createRequire} from 'node:module';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

import {
  ALLOWED_VERTEX_MODELS,
  meterVertexRequest,
  VERTEX_LOCATION,
  VERTEX_PROJECT,
} from './budget.ts';

const ROUTE_RE = /^\/([a-z0-9@._-]+):(streamRawPredict|rawPredict)$/;

export interface VertexProxyOptions {
  host?: string;
  port?: number;
  project?: string;
  location?: string;
  budgetDir?: string;
  liveFlag?: string;
  getAuthToken?: () => Promise<string>;
  upstreamFetch?: typeof fetch;
}

export interface RunningVertexProxy {
  server: Server;
  host: string;
  port: number;
  url: string;
  close(): Promise<void>;
}

interface AuthClientLike {
  getAccessToken(): Promise<{token?: string | null}>;
}

interface GoogleAuthLike {
  getClient(): Promise<AuthClientLike>;
}

function defaultTokenProvider(): () => Promise<string> {
  let authPromise: Promise<GoogleAuthLike> | undefined;

  const getAuth = (): Promise<GoogleAuthLike> => {
    if (!authPromise) {
      authPromise = (async () => {
        const selfRequire = createRequire(import.meta.url);
        const vertexPkg = selfRequire.resolve(
          '@ai-sdk/google-vertex/package.json',
        );

        const vertexRequire = createRequire(vertexPkg);
        const {GoogleAuth} = vertexRequire('google-auth-library') as {
          GoogleAuth: new (opts: {scopes: string[]}) => GoogleAuthLike;
        };

        return new GoogleAuth({
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        });
      })();
    }

    return authPromise;
  };

  return async () => {
    const auth = await getAuth();
    const client = await auth.getClient();
    const {token} = await client.getAccessToken();
    if (!token) throw new Error('Failed to obtain Vertex ADC access token');

    return token;
  };
}

function vertexBaseHost(location: string): string {
  if (location === 'global') return 'aiplatform.googleapis.com';
  if (location === 'eu' || location === 'us')
    return `aiplatform.${location}.rep.googleapis.com`;

  return `${location}-aiplatform.googleapis.com`;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, {'content-type': 'application/json'});
  res.end(JSON.stringify(body));
}

/**
 * Starts the host-side Vertex HTTP proxy. Containers point `--base-url` at
 * `http://host.docker.internal:<port>/v1` (the Anthropic API) so GCP ADC credentials never enter Docker.
 */
export async function startVertexProxy(
  opts: VertexProxyOptions = {},
): Promise<RunningVertexProxy> {
  const host = opts.host ?? '0.0.0.0';
  const port = opts.port ?? 0;
  const project =
    opts.project ?? process.env.GOOGLE_VERTEX_PROJECT ?? VERTEX_PROJECT;

  const location =
    opts.location ?? process.env.GOOGLE_VERTEX_LOCATION ?? VERTEX_LOCATION;

  const getAuthToken = opts.getAuthToken ?? defaultTokenProvider();

  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') {
        sendJson(res, 200, {ok: true});

        return;
      }

      if (req.method !== 'POST' || !req.url) {
        sendJson(res, 405, {error: 'Method not allowed'});

        return;
      }

      const pathOnly = req.url.split('?')[0] ?? '';
      let modelId: string | undefined;
      let action: string | undefined;
      let body: string;

      if (pathOnly === '/v1/messages') {
        // The Anthropic API, as `loop --model anthropic/<model> --base-url <proxy>/v1` calls it: the same request on
        // Vertex, with the model in the path and Vertex's API version in the body.
        const {model, ...request} = JSON.parse(await readBody(req)) as {
          model?: unknown;
          stream?: unknown;
        };

        modelId = typeof model === 'string' ? model : undefined;
        action = request.stream ? 'streamRawPredict' : 'rawPredict';
        body = JSON.stringify({
          ...request,
          anthropic_version: 'vertex-2023-10-16',
        });
      } else {
        [, modelId, action] = ROUTE_RE.exec(pathOnly) ?? [];
        body = await readBody(req);
      }

      if (!modelId || !action) {
        sendJson(res, 404, {error: 'Unknown Vertex route: ' + pathOnly});

        return;
      }

      const streaming = action === 'streamRawPredict';

      if (!ALLOWED_VERTEX_MODELS.has(modelId)) {
        sendJson(res, 403, {error: 'Disallowed Vertex model: ' + modelId});

        return;
      }

      const token = await getAuthToken();
      const upstreamUrl = `https://${vertexBaseHost(location)}/v1/projects/${project}/locations/${location}/publishers/anthropic/models/${modelId}:${action}`;

      const forwardHeaders: Record<string, string> = {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      };

      const betaHeader = req.headers['anthropic-beta'];

      if (typeof betaHeader === 'string') {
        forwardHeaders['anthropic-beta'] = betaHeader;
      }

      const response = await meterVertexRequest({
        modelId,
        streaming,
        url: upstreamUrl,
        init: {
          method: 'POST',
          headers: forwardHeaders,
          body,
        },
        budgetDir: opts.budgetDir,
        liveFlag: opts.liveFlag,
        upstreamFetch: opts.upstreamFetch,
      });

      const contentType =
        response.headers.get('content-type') ??
        (streaming ? 'text/event-stream' : 'application/json');

      res.writeHead(response.status, {'content-type': contentType});

      if (!response.body) {
        res.end();

        return;
      }

      const nodeStream = Readable.fromWeb(
        response.body as Parameters<typeof Readable.fromWeb>[0],
      );

      for await (const chunk of nodeStream) {
        if (res.destroyed) break;
        res.write(chunk);
      }

      res.end();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (!res.headersSent) {
        sendJson(res, 502, {error: message});
      } else if (!res.destroyed) {
        res.end();
      }
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();

  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to resolve bound proxy port');
  }

  return {
    server,
    host,
    port: addr.port,
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${addr.port}`,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close(err => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}

async function main(): Promise<void> {
  const {values} = parseArgs({
    args: process.argv.slice(2),
    options: {
      host: {type: 'string', default: '0.0.0.0'},
      port: {type: 'string', default: '0'},
      project: {type: 'string'},
      location: {type: 'string'},
    },
  });

  const proxy = await startVertexProxy({
    host: values.host,
    port: Number(values.port),
    project: values.project,
    location: values.location,
  });

  process.stdout.write(
    JSON.stringify({host: proxy.host, port: proxy.port}) + '\n',
  );

  const shutdown = (): void => {
    void proxy.close().finally(() => process.exit(0));
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);

if (isMain) {
  void main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
