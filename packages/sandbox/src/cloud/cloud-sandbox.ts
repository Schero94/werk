import {randomUUID} from 'node:crypto';
import path from 'node:path';

import {CappedBuffer} from '../capped-buffer.ts';
import type {
  DirEntry,
  ExecOptions,
  ExecResult,
  FileStat,
  Location,
  Mount,
  Platform,
  RunOptions,
  RunResult,
  Sandbox,
} from '../types.ts';
import {type CloudProvider, shq} from './provider.ts';

const posix = path.posix;
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT = 64 * 1024;

/** Where a workspace folder is cloned from. */
export interface CloudOrigin {
  /** An https or ssh URL; ssh is cloned over https. */
  url: string;
  /** What the thread's branch starts at: a commit or branch on the remote; the remote's default branch when absent. */
  ref?: string;
}

/** A repository a cloud workspace is cloned from, one folder per repo. */
export interface CloudRepo {
  /** The folder's name in the workspace, as on the laptop. */
  name: string;
  /** Looked up when the box is first set up, e.g. from the laptop's checkout; never before. */
  origin: () => Promise<CloudOrigin>;
}

/** The same calls as the host's `GitHost`, so snapshots, turn diffs and commits run in the box. */
export interface BoxGit {
  git(
    cwd: string,
    args: readonly string[],
    env?: Record<string, string>,
  ): Promise<string>;
  size(abs: string): Promise<number | undefined>;
  tempPath(): string;
  writeFile(abs: string, data: string): Promise<void>;
  remove(abs: string): Promise<void>;
}

export interface CloudSandboxOptions {
  provider: CloudProvider;
  repos: readonly CloudRepo[];
  /** The branch the thread works on, e.g. `rokura/<thread>`. */
  branch: string;
  /** The box this thread already has, to reuse. */
  boxId?: string;
  /** Called with a new box's id so the host can save it with the thread. */
  onBox?: (id: string) => void;
  /** For cloning and pushing private repositories. Sent with each git call; never written into the repository. */
  gitToken?: string;
  labels?: Record<string, string>;
  /** "Starting cloud sandbox…" and the like, while the box is made or woken. */
  onProgress?: (message: string) => void;
  maxOutputBytes?: number;
}

/**
 * A thread's workspace in a box rented from a cloud provider: the agent's `Sandbox`, plus `git` for the host's own git
 * work on the thread's files. Nothing touches this computer's disk. The box is made, or woken, on first use.
 */
export class CloudSandbox implements Sandbox {
  readonly mounts: readonly Mount[];
  readonly description =
    'cloud sandbox: a separate Linux machine; commands cannot reach this computer, network allowed';
  readonly platform: Platform = {os: 'linux', release: '', shell: '/bin/sh'};
  readonly git: BoxGit;

  private boxId: string | undefined;
  private origins: string[] = [];
  private starting: Promise<string> | undefined;
  private readonly maxOutputBytes: number;

  constructor(private readonly opts: CloudSandboxOptions) {
    if (opts.repos.length === 0)
      throw new Error('A cloud sandbox needs at least one repository');
    this.boxId = opts.boxId;
    this.maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
    this.mounts = opts.repos.map(r => ({
      name: r.name,
      path: posix.join(opts.provider.workdir, r.name),
    }));

    const box = () => this.ready();
    const provider = opts.provider;

    this.git = {
      git: async (cwd, args, env = {}) => {
        const id = await box();
        const res = await provider.exec(id, gitCommand(args), {
          cwd,
          env: {...this.gitEnv(), ...env},
        });

        if (res.exitCode !== 0)
          throw new Error(
            `git ${args.join(' ')} failed: ${(res.stderr || res.stdout).trim()}`,
          );

        return res.stdout.trim();
      },
      size: async abs => (await provider.stat(await box(), abs))?.size,
      tempPath: () => `/tmp/rokura-${randomUUID()}`,
      writeFile: async (abs, data) =>
        provider.writeFile(await box(), abs, data),
      remove: async abs => {
        await provider.exec(await box(), `rm -rf ${shq(abs)}`);
      },
    };
  }

  /** The box's id once it has one. */
  get box(): string | undefined {
    return this.boxId;
  }

  /** Makes or wakes the box and clones what's missing; every call waits for it, so callers needn't. */
  ready(): Promise<string> {
    this.starting ??= this.prepare().catch(err => {
      this.starting = undefined;
      throw err;
    });

    return this.starting;
  }

  /** Stops the box; the next call wakes it. */
  async stop(): Promise<void> {
    const id = this.boxId;
    this.starting = undefined;
    if (id) await this.opts.provider.stop(id);
  }

  /** Deletes the box and everything in it. */
  async destroy(): Promise<void> {
    const id = this.boxId;
    this.starting = undefined;
    this.boxId = undefined;
    if (id) await this.opts.provider.delete(id);
  }

  resolve(workspacePath: string): string {
    if (this.mounts.length > 1 && isRootPath(workspacePath))
      throw new Error(
        `The workspace root only holds folders. Start the path with one of: ${this.folderList()}`,
      );

    return this.locateOne(workspacePath).abs;
  }

  locate(workspacePath: string): Location[] {
    if (this.mounts.length > 1 && isRootPath(workspacePath))
      return this.mounts.map(mount => ({mount, abs: mount.path}));

    return [this.locateOne(workspacePath)];
  }

  async readFile(workspacePath: string): Promise<string> {
    const abs = this.resolve(workspacePath);

    return this.opts.provider.readFile(await this.ready(), abs);
  }

  async writeFile(workspacePath: string, data: string): Promise<void> {
    const abs = this.resolve(workspacePath);
    await this.opts.provider.writeFile(await this.ready(), abs, data);
  }

  async exec(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    const cwd =
      opts.cwd === undefined ? this.mounts[0]!.path : this.resolve(opts.cwd);

    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const id = await this.ready();
    const res = await this.opts.provider.exec(id, command, {cwd, timeoutMs});

    const text = res.stdout + res.stderr;
    const output = new CappedBuffer(this.maxOutputBytes);
    output.append(text);
    if (text) opts.onChunk?.(text);
    const timedOut = res.timedOut === true;

    return {
      exitCode: timedOut ? null : res.exitCode,
      output: output.toString(),
      timedOut,
      truncated: output.truncated,
    };
  }

  async run(
    file: string,
    args: readonly string[],
    opts: RunOptions,
  ): Promise<RunResult> {
    const id = await this.ready();
    const res = await this.opts.provider.exec(
      id,
      `command -v ${shq(file)} >/dev/null || exit 127; ${[file, ...args].map(shq).join(' ')}`,
      {cwd: opts.cwd, timeoutMs: opts.timeoutMs},
    );

    if (res.exitCode === 127 && !res.stdout)
      throw Object.assign(new Error(`${file} is not installed`), {
        code: 'ENOENT',
      });

    return res;
  }

  async readDir(abs: string): Promise<DirEntry[]> {
    return this.opts.provider.list(await this.ready(), abs);
  }

  async stat(abs: string): Promise<FileStat | undefined> {
    return this.opts.provider.stat(await this.ready(), abs);
  }

  async readAbsolute(abs: string): Promise<string> {
    return this.opts.provider.readFile(await this.ready(), abs);
  }

  private async prepare(): Promise<string> {
    const {provider, onProgress, onBox} = this.opts;
    let id = this.boxId;

    if (id) {
      onProgress?.('Waking cloud sandbox…');

      try {
        await provider.start(id);
      } catch (err) {
        console.warn(
          `Cloud sandbox ${id} can't be started (${(err as Error).message}); making a new one.`,
        );

        id = undefined;
      }
    }

    if (!id) {
      onProgress?.('Starting cloud sandbox…');
      id = await provider.create({labels: this.opts.labels ?? {}});
      this.boxId = id;
      onBox?.(id);
    }

    const origins = await Promise.all(this.opts.repos.map(r => r.origin()));
    this.origins = origins.map(o => o.url);

    for (const [i, repo] of this.opts.repos.entries()) {
      const dir = this.mounts[i]!.path;
      if (await provider.stat(id, posix.join(dir, '.git'))) continue;
      onProgress?.(`Cloning ${repo.name}…`);
      await this.clone(id, repo.name, origins[i]!, dir);
    }

    return id;
  }

  private async clone(
    id: string,
    name: string,
    origin: CloudOrigin,
    dir: string,
  ) {
    const {provider, branch} = this.opts;

    const run = async (args: string[], cwd?: string) => {
      const res = await provider.exec(id, gitCommand(args), {
        cwd,
        env: this.gitEnv(),
        timeoutMs: 600_000,
      });

      if (res.exitCode !== 0)
        throw new Error(
          `Couldn't set up ${name} in the cloud sandbox: git ${args[0]} failed: ${(res.stderr || res.stdout).trim()}`,
        );

      return res.stdout.trim();
    };

    await run(['clone', httpsRemote(origin.url), dir]);
    const ref = origin.ref;

    if (ref) {
      // A commit the default clone lacks (another branch's) is fetched on its own.
      await run(['fetch', 'origin', ref], dir).catch(() => '');
      await run(['checkout', '-B', branch, ref], dir).catch(() =>
        run(['checkout', '-B', branch, `origin/${ref}`], dir),
      );
    } else await run(['checkout', '-B', branch], dir);
    await run(['config', 'user.name', 'Rokura'], dir);
    await run(['config', 'user.email', 'agent@rokura.local'], dir);
  }

  /** Auth for the clone's host, given as git config through the environment so it's never saved in the repo. */
  private gitEnv(): Record<string, string> {
    const token = this.opts.gitToken;
    if (!token) return {GIT_TERMINAL_PROMPT: '0'};
    const origins = [
      ...new Set(
        this.origins.flatMap(url => {
          try {
            return [new URL(httpsRemote(url)).origin];
          } catch {
            return [];
          }
        }),
      ),
    ];

    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    const env: Record<string, string> = {
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_COUNT: String(origins.length),
    };

    origins.forEach((origin, i) => {
      env[`GIT_CONFIG_KEY_${i}`] = `http.${origin}/.extraheader`;
      env[`GIT_CONFIG_VALUE_${i}`] = `Authorization: Basic ${basic}`;
    });

    return env;
  }

  private locateOne(workspacePath: string): Location {
    let abs: string;
    let candidates: readonly Mount[];

    if (this.mounts.length === 1) {
      candidates = this.mounts;
      abs = posix.resolve(this.mounts[0]!.path, workspacePath);
    } else if (posix.isAbsolute(workspacePath)) {
      candidates = this.mounts;
      abs = posix.resolve(workspacePath);
    } else {
      const norm = posix.normalize(workspacePath);
      const cut = norm.indexOf('/');
      const head = cut === -1 ? norm : norm.slice(0, cut);
      const mount = this.mounts.find(m => m.name === head);
      if (head === '..')
        throw new Error(`Path is outside the workspace: ${workspacePath}`);
      if (!mount)
        throw new Error(
          `Path must start with a workspace folder (${this.folderList()}): ${workspacePath}`,
        );
      candidates = [mount];
      abs = posix.resolve(mount.path, cut === -1 ? '.' : norm.slice(cut + 1));
    }

    const mount = candidates.find(
      m => abs === m.path || abs.startsWith(m.path + '/'),
    );

    if (!mount)
      throw new Error(`Path is outside the workspace: ${workspacePath}`);

    return {mount, abs};
  }

  private folderList(): string {
    return this.mounts.map(m => `${m.name}/`).join(', ');
  }
}

function gitCommand(args: readonly string[]): string {
  return ['git', ...args].map(shq).join(' ');
}

/** `git@host:owner/repo.git` as `https://host/owner/repo.git`, since the box authenticates over https. */
export function httpsRemote(url: string): string {
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(url);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  const ssh = /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/.exec(url);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;

  return url;
}

function isRootPath(p: string): boolean {
  const norm = posix.normalize(p);

  return norm === '.' || norm === './' || norm === '';
}
