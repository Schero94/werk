import {randomUUID} from 'node:crypto';

import {
  type BoxExecResult,
  type CloudProvider,
  notFound,
  SandboxError,
  shq,
} from './provider.ts';

export interface DaytonaOptions {
  apiKey: string;
  /** https://app.daytona.io/api by default. */
  apiUrl?: string;
  /** Minutes without activity before Daytona stops a box. */
  autoStopMinutes?: number;
  fetch?: typeof fetch;
}

interface SandboxDto {
  id: string;
  state?: string;
  toolboxProxyUrl?: string;
  errorReason?: string;
}

const DEFAULT_URL = 'https://app.daytona.io/api';
const WORKDIR = '/home/daytona/workspace';

/**
 * Daytona as a cloud sandbox provider, over its REST API (the SDK pulls in far more than these few calls need). The
 * control plane makes, starts and stops boxes; each box's toolbox runs commands and moves files.
 */
export function daytona(opts: DaytonaOptions): CloudProvider {
  const api = (opts.apiUrl || DEFAULT_URL).replace(/\/+$/, '');
  const doFetch = opts.fetch ?? fetch;
  const toolboxes = new Map<string, string>();
  const headers = {
    Authorization: `Bearer ${opts.apiKey}`,
    'X-Daytona-Source': 'rokura',
  };

  async function call(
    url: string,
    init: RequestInit & {timeoutMs?: number} = {},
  ): Promise<Response> {
    const res = await doFetch(url, {
      ...init,
      headers: {...headers, ...init.headers},
      signal: AbortSignal.timeout(init.timeoutMs ?? 60_000),
    });

    if (!res.ok && res.status !== 404) {
      const body = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403)
        throw new SandboxError(
          "Daytona didn't accept the saved API key. Check it in Settings → Cloud.",
          res.status,
        );

      throw new SandboxError(
        `Cloud sandbox request failed (${res.status}): ${body.slice(0, 300) || res.statusText}`,
        res.status,
      );
    }

    return res;
  }

  async function json<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await call(url, init);
    if (res.status === 404) throw notFound(url);

    return (await res.json()) as T;
  }

  async function waitFor(id: string, state: string): Promise<SandboxDto> {
    const deadline = Date.now() + 180_000;

    for (;;) {
      const dto = await json<SandboxDto>(`${api}/sandbox/${id}`);
      if (dto.state === state) return dto;
      if (dto.state === 'error' || dto.state === 'build_failed')
        throw new Error(
          `Cloud sandbox failed to start: ${dto.errorReason ?? dto.state}`,
        );
      if (Date.now() > deadline)
        throw new Error(`Cloud sandbox didn't reach "${state}" in time.`);
      await new Promise(r => setTimeout(r, 1000));
    }
  }

  async function toolbox(id: string): Promise<string> {
    const known = toolboxes.get(id);
    if (known) return known;
    const dto = await json<SandboxDto>(`${api}/sandbox/${id}`);
    const proxy =
      dto.toolboxProxyUrl ??
      (await json<{url: string}>(`${api}/sandbox/${id}/toolbox-proxy-url`)).url;

    const base = `${proxy.replace(/\/+$/, '')}/${id}`;
    toolboxes.set(id, base);

    return base;
  }

  const q = (abs: string) => `?path=${encodeURIComponent(abs)}`;

  async function execRaw(
    id: string,
    command: string,
    cwd?: string,
    env?: Record<string, string>,
    timeoutMs = 120_000,
  ) {
    return json<{exitCode?: number; code?: number; result?: string}>(
      `${await toolbox(id)}/process/execute`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          command,
          cwd,
          envs: env && Object.keys(env).length ? env : undefined,
          timeout: Math.ceil(timeoutMs / 1000),
        }),
        timeoutMs: timeoutMs + 15_000,
      } as RequestInit,
    );
  }

  return {
    name: 'daytona',
    workdir: WORKDIR,

    async create({labels}) {
      const dto = await json<SandboxDto>(`${api}/sandbox`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          labels: {...labels, app: 'rokura'},
          autoStopInterval: opts.autoStopMinutes ?? 15,
        }),
      });

      await waitFor(dto.id, 'started');
      await execRaw(dto.id, `mkdir -p ${shq(WORKDIR)}`);

      return dto.id;
    },

    async start(id) {
      const dto = await json<SandboxDto>(`${api}/sandbox/${id}`);
      if (dto.state === 'started') return;
      await call(`${api}/sandbox/${id}/start`, {method: 'POST'});
      toolboxes.delete(id);
      await waitFor(id, 'started');
    },

    async stop(id) {
      await call(`${api}/sandbox/${id}/stop`, {method: 'POST'});
    },

    async previewUrl(id, port) {
      const link = await json<{url: string; token?: string}>(
        `${api}/sandbox/${id}/ports/${port}/preview-url`,
      );

      // A private sandbox's link needs its token; Daytona takes it as a query parameter too.
      return link.token
        ? `${link.url}${link.url.includes('?') ? '&' : '?'}DAYTONA_SANDBOX_AUTH_KEY=${encodeURIComponent(link.token)}`
        : link.url;
    },

    async delete(id) {
      toolboxes.delete(id);
      await call(`${api}/sandbox/${id}`, {method: 'DELETE'});
    },

    async exec(id, command, o = {}): Promise<BoxExecResult> {
      // The toolbox gives stdout and stderr as one; stderr goes to a file and comes back after a marker.
      const marker = `__rokura_stderr_${randomUUID()}__`;
      const err = `/tmp/${marker}`;
      const script = `{ ${command}\n} 2>${err}; c=$?; printf '\\n${marker}\\n'; cat ${err}; rm -f ${err}; exit $c`;
      let res: Awaited<ReturnType<typeof execRaw>>;

      try {
        res = await execRaw(
          id,
          `sh -c ${shq(script)}`,
          o.cwd,
          o.env,
          o.timeoutMs,
        );
      } catch (e) {
        if (/time(d)?out|\((408|504)\)/i.test((e as Error).message))
          return {exitCode: 137, stdout: '', stderr: '', timedOut: true};
        throw e;
      }

      const out = res.result ?? '';
      const cut = out.lastIndexOf(`\n${marker}\n`);

      return {
        exitCode: res.exitCode ?? res.code ?? 0,
        stdout: cut === -1 ? out : out.slice(0, cut),
        stderr: cut === -1 ? '' : out.slice(cut + marker.length + 2),
      };
    },

    async readFile(id, abs) {
      const res = await call(`${await toolbox(id)}/files/download${q(abs)}`);
      if (res.status === 404) throw notFound(abs);

      return res.text();
    },

    async readBytes(id, abs) {
      const res = await call(`${await toolbox(id)}/files/download${q(abs)}`);
      if (res.status === 404) throw notFound(abs);

      return new Uint8Array(await res.arrayBuffer());
    },

    async writeFile(id, abs, data) {
      const dir = abs.slice(0, abs.lastIndexOf('/')) || '/';
      await execRaw(id, `mkdir -p ${shq(dir)}`);
      const form = new FormData();
      form.append('file', new Blob([data]), abs.split('/').pop());
      await call(`${await toolbox(id)}/files/upload-v2${q(abs)}`, {
        method: 'POST',
        body: form,
      });
    },

    async list(id, abs) {
      const entries = await json<{name: string; isDir: boolean}[]>(
        `${await toolbox(id)}/files${q(abs)}`,
      );

      return entries.map(e => ({name: e.name, dir: e.isDir}));
    },

    async stat(id, abs) {
      // A missing path is a 404 on some toolbox versions and a 400 on others.
      const res = await call(`${await toolbox(id)}/files/info${q(abs)}`).catch(
        (err: Error) => {
          if (/\(400\)/.test(err.message)) return undefined;
          throw err;
        },
      );

      if (!res || res.status === 404) return undefined;
      const info = (await res.json()) as {size: number; modTime?: string};

      return {size: info.size, mtimeMs: Date.parse(info.modTime ?? '') || 0};
    },
  };
}
