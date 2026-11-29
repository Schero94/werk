import type {DirEntry, FileStat} from '../types.ts';
import {isDaytonaBoxStoppedError} from './daytona.ts';
import {
  type BoxExecOptions,
  type BoxExecResult,
  type CloudProvider,
  notFound,
  SandboxError,
} from './provider.ts';

/** Authenticated JSON RPC endpoint on the cloud account server that proxies managed cloud sandboxes. */
export const CLOUD_PROVIDER_RPC_PATH = '/api/cloud-provider';

/** Default workspace root inside server-managed Daytona boxes. */
const DEFAULT_WORKDIR = '/home/daytona/workspace';

export interface RemoteCloudProviderOptions {
  /** Base URL of the cloud account server (e.g. `https://loop.example.com`). */
  serverUrl: string;
  /** Bearer session token for the signed-in account. */
  token: string;
  /** Override workspace root when the server uses a non-Daytona provider (e.g. local boxes in dev). */
  workdir?: string;
  /** Custom `fetch` implementation for tests. */
  fetch?: typeof globalThis.fetch;
  /** Called if the server rejects the session token with HTTP 401. */
  onUnauthorized?: () => void;
}

interface CloudProviderRpcOk {
  ok: true;
  value: unknown;
}

interface CloudProviderRpcErr {
  ok: false;
  error: string;
  code?: string;
  sandboxError?: boolean;
  status?: number;
}

type CloudProviderRpcResponse = CloudProviderRpcOk | CloudProviderRpcErr;

export function serializeCloudProviderError(err: unknown): CloudProviderRpcErr {
  if (err instanceof SandboxError) {
    return {
      ok: false,
      error: err.message,
      sandboxError: true,
      ...(err.status !== undefined && {status: err.status}),
    };
  }

  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as {code?: unknown}).code)
      : undefined;

  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err),
    ...(code && {code}),
  };
}

/**
 * Server-side dispatcher for `POST /api/cloud-provider` RPC calls from a signed-in desktop host.
 */
export async function dispatchCloudProviderRpc(
  provider: CloudProvider,
  op: string,
  args: unknown[],
): Promise<unknown> {
  switch (op) {
    case 'create': {
      const opts = (args[0] ?? {}) as {
        labels: Record<string, string>;
        size?: 'small' | 'medium' | 'large';
      };

      return provider.create(opts);
    }

    case 'start':
      await provider.start(args[0] as string);

      return null;
    case 'stop':
      await provider.stop(args[0] as string);

      return null;
    case 'delete':
      await provider.delete(args[0] as string);

      return null;

    case 'exec': {
      const [id, command, opts] = args as [
        string,
        string,
        Pick<
          BoxExecOptions,
          'cwd' | 'env' | 'timeoutMs' | 'shell' | 'maxOutputBytes'
        >?,
      ];

      return provider.exec(id, command, opts);
    }

    case 'readFile':
      return provider.readFile(args[0] as string, args[1] as string);

    case 'readBytes': {
      const bytes = await provider.readBytes(
        args[0] as string,
        args[1] as string,
      );

      return Buffer.from(bytes).toString('base64');
    }

    case 'writeFile':
      await provider.writeFile(
        args[0] as string,
        args[1] as string,
        args[2] as string,
      );

      return null;
    case 'list':
      return provider.list(args[0] as string, args[1] as string);
    case 'stat':
      return (
        (await provider.stat(args[0] as string, args[1] as string)) ?? null
      );

    case 'previewUrl': {
      if (!provider.previewUrl) {
        throw new SandboxError(
          'Cloud previews are not supported on this server.',
        );
      }

      return provider.previewUrl(args[0] as string, args[1] as number);
    }

    default:
      throw new Error(`Unknown cloud provider op: ${op}`);
  }
}

/**
 * A `CloudProvider` that delegates sandbox lifecycle and file/exec calls to the signed-in account server's
 * managed provider (`POST /api/cloud-provider`), keeping server-side Daytona credentials off the desktop.
 */
export function remoteCloudProvider(
  options: RemoteCloudProviderOptions,
): CloudProvider {
  const baseUrl = options.serverUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}${CLOUD_PROVIDER_RPC_PATH}`;
  const fetchFn = options.fetch ?? globalThis.fetch;

  async function rpc<T>(
    op: string,
    args: unknown[],
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.token}`,
      },
      body: JSON.stringify({op, args}),
      ...(signal && {signal}),
    });

    if (res.status === 401) {
      options.onUnauthorized?.();
      throw new SandboxError(
        'Your cloud session expired. Sign in again in Settings → Cloud.',
        401,
      );
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new SandboxError(
        detail || `Cloud sandbox request failed (${res.status}).`,
        res.status,
      );
    }

    const body = (await res.json()) as CloudProviderRpcResponse;

    if (!body.ok) {
      if (body.sandboxError) throw new SandboxError(body.error, body.status);
      if (body.code === 'ENOENT') throw notFound(body.error);
      const err = new Error(body.error) as Error & {code?: string};
      if (body.code) err.code = body.code;
      throw err;
    }

    return body.value as T;
  }

  return {
    name: 'remote',
    workdir: options.workdir ?? DEFAULT_WORKDIR,
    isBoxStoppedError: isDaytonaBoxStoppedError,

    async create(opts) {
      opts.onProgress?.({
        stage: 'creating',
        message: 'Creating cloud sandbox…',
      });

      return rpc<string>('create', [
        {labels: opts.labels, ...(opts.size && {size: opts.size})},
      ]);
    },

    async start(id, opts) {
      opts?.onProgress?.({
        stage: 'waking',
        message: 'Waking cloud sandbox…',
      });

      await rpc<null>('start', [id]);
    },

    async stop(id) {
      await rpc<null>('stop', [id]);
    },

    async delete(id) {
      await rpc<null>('delete', [id]);
    },

    async exec(id, command, opts) {
      const serializable = opts
        ? {
            ...(opts.cwd !== undefined && {cwd: opts.cwd}),
            ...(opts.env !== undefined && {env: opts.env}),
            ...(opts.timeoutMs !== undefined && {timeoutMs: opts.timeoutMs}),
            ...(opts.shell !== undefined && {shell: opts.shell}),
            ...(opts.maxOutputBytes !== undefined && {
              maxOutputBytes: opts.maxOutputBytes,
            }),
          }
        : undefined;

      const result = await rpc<BoxExecResult>(
        'exec',
        [id, command, serializable],
        opts?.signal,
      );

      if (opts?.onChunk && result.stdout) opts.onChunk(result.stdout);

      return result;
    },

    readFile(id, abs) {
      return rpc<string>('readFile', [id, abs]);
    },

    async readBytes(id, abs) {
      const b64 = await rpc<string>('readBytes', [id, abs]);

      return new Uint8Array(Buffer.from(b64, 'base64'));
    },

    async writeFile(id, abs, data) {
      await rpc<null>('writeFile', [id, abs, data]);
    },

    list(id, abs) {
      return rpc<DirEntry[]>('list', [id, abs]);
    },

    async stat(id, abs) {
      const res = await rpc<FileStat | null>('stat', [id, abs]);

      return res ?? undefined;
    },

    previewUrl(id, port) {
      return rpc<string>('previewUrl', [id, port]);
    },
  };
}
