import {execFile, spawn} from 'node:child_process';
import {existsSync, realpathSync} from 'node:fs';
import {mkdir, readdir, readFile, stat, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {CappedBuffer} from './capped-buffer.ts';
import {commandEnv} from './env.ts';
import {
  type NetworkMode,
  SEATBELT_BIN,
  seatbeltArgs,
  seatbeltAvailable,
} from './seatbelt.ts';
import type {
  DirEntry,
  ExecOptions,
  ExecResult,
  FileStat,
  LocalSandboxOptions,
  Location,
  Mount,
  Platform,
  RunOptions,
  RunResult,
  Sandbox,
} from './types.ts';

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT = 64 * 1024;

export class LocalSandbox implements Sandbox {
  readonly mounts: readonly Mount[];
  readonly description: string;
  readonly platform: Platform = {
    os: process.platform,
    release: os.release(),
    shell:
      process.platform === 'win32'
        ? 'cmd.exe'
        : (process.env.SHELL ?? '/bin/sh'),
  };
  private readonly useSeatbelt: boolean;
  private readonly network: NetworkMode;
  private readonly maxOutputBytes: number;

  constructor(opts: LocalSandboxOptions) {
    const mounts =
      opts.mounts ??
      (opts.root
        ? [{name: path.basename(path.resolve(opts.root)), path: opts.root}]
        : []);

    if (mounts.length === 0)
      throw new Error('A sandbox needs at least one folder');
    const names = new Set<string>();
    this.mounts = mounts.map(({name, path: dir}) => {
      if (!name || name === '.' || name === '..' || /[\\/]/.test(name))
        throw new Error(`Invalid folder name: "${name}"`);
      if (names.has(name)) throw new Error(`Duplicate folder name: "${name}"`);
      names.add(name);

      return {name, path: realpathSync(path.resolve(dir))};
    });

    const net = opts.allowNetwork ?? 'off';
    this.network = net === true ? 'full' : net === false ? 'off' : net;
    this.maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;

    const isolation = opts.isolation ?? 'auto';

    if (isolation === 'seatbelt' && !seatbeltAvailable()) {
      throw new Error(
        'Seatbelt isolation requested but sandbox-exec is not available',
      );
    }

    this.useSeatbelt = isolation !== 'none' && seatbeltAvailable();
    this.description = this.useSeatbelt
      ? `macOS seatbelt: writes limited to workspace and temp dirs, network ${{off: 'blocked', git: 'limited to SSH, HTTP(S) and git ports', full: 'allowed'}[this.network]}`
      : "no OS isolation: commands run with your user's full permissions";
  }

  resolve(workspacePath: string): string {
    if (this.mounts.length > 1 && isRootPath(workspacePath)) {
      throw new Error(
        `The workspace root only holds folders. Start the path with one of: ${this.folderList()}`,
      );
    }

    return this.locateOne(workspacePath).abs;
  }

  locate(workspacePath: string): Location[] {
    if (this.mounts.length > 1 && isRootPath(workspacePath))
      return this.mounts.map(mount => ({mount, abs: mount.path}));

    return [this.locateOne(workspacePath)];
  }

  async readFile(workspacePath: string): Promise<string> {
    return readFile(this.resolve(workspacePath), 'utf8');
  }

  async writeFile(workspacePath: string, data: string): Promise<void> {
    const abs = this.resolve(workspacePath);
    await mkdir(path.dirname(abs), {recursive: true});
    await writeFile(abs, data, 'utf8');
  }

  run(
    file: string,
    args: readonly string[],
    opts: RunOptions,
  ): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      execFile(
        file,
        [...args],
        {
          cwd: opts.cwd,
          signal: opts.signal,
          timeout: opts.timeoutMs,
          maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,
          encoding: 'utf8',
        },
        (err, stdout, stderr) => {
          if (!err) return resolve({exitCode: 0, stdout, stderr});
          const code = (err as {code?: unknown}).code;
          if (typeof code === 'number')
            return resolve({exitCode: code, stdout, stderr});
          reject(Object.assign(err, {stderr}));
        },
      );
    });
  }

  async readDir(abs: string): Promise<DirEntry[]> {
    const entries = await readdir(abs, {withFileTypes: true});

    return entries.map(e => ({name: e.name, dir: e.isDirectory()}));
  }

  async stat(abs: string): Promise<FileStat | undefined> {
    return stat(abs).then(
      s => ({size: s.size, mtimeMs: s.mtimeMs}),
      () => undefined,
    );
  }

  readAbsolute(abs: string): Promise<string> {
    return readFile(abs, 'utf8');
  }

  private locateOne(workspacePath: string): Location {
    let abs: string;
    let candidates: readonly Mount[];

    if (this.mounts.length === 1) {
      candidates = this.mounts;
      abs = path.resolve(this.mounts[0]!.path, workspacePath);
    } else if (path.isAbsolute(workspacePath)) {
      candidates = this.mounts;
      abs = path.resolve(workspacePath);
    } else {
      const norm = path.normalize(workspacePath);
      const cut = norm.indexOf(path.sep);
      const head = cut === -1 ? norm : norm.slice(0, cut);
      const mount = this.mounts.find(m => m.name === head);
      if (head === '..')
        throw new Error(`Path is outside the workspace: ${workspacePath}`);
      if (!mount)
        throw new Error(
          `Path must start with a workspace folder (${this.folderList()}): ${workspacePath}`,
        );
      candidates = [mount];
      abs = path.resolve(mount.path, cut === -1 ? '.' : norm.slice(cut + 1));
    }

    // Resolve symlinks on the deepest existing ancestor so links can't point outside the mount.
    let existing = abs;
    while (!existsSync(existing)) existing = path.dirname(existing);
    const real = path.join(
      realpathSync(existing),
      path.relative(existing, abs),
    );

    const mount = candidates.find(
      m => real === m.path || real.startsWith(m.path + path.sep),
    );

    if (!mount)
      throw new Error(`Path is outside the workspace: ${workspacePath}`);

    return {mount, abs: real};
  }

  private folderList(): string {
    return this.mounts.map(m => `${m.name}/`).join(', ');
  }

  exec(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    const [file, args] = this.buildCommand(command);
    const child = spawn(file, args, {
      cwd:
        opts.cwd === undefined ? this.mounts[0]!.path : this.resolve(opts.cwd),
      env: commandEnv(process.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });

    const output = new CappedBuffer(this.maxOutputBytes);
    let timedOut = false;

    const kill = () => {
      if (child.exitCode !== null) return;

      if (process.platform !== 'win32' && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');

          return;
        } catch {}
      }

      child.kill('SIGKILL');
    };

    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    opts.signal?.addEventListener('abort', kill, {once: true});

    const onData = (buf: Buffer) => {
      const text = buf.toString('utf8');
      output.append(text);
      opts.onChunk?.(text);
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    return new Promise((resolve, reject) => {
      child.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });

      child.on('close', code => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', kill);
        resolve({
          exitCode: code,
          output: output.toString(),
          timedOut,
          truncated: output.truncated,
        });
      });
    });
  }

  private buildCommand(command: string): [string, string[]] {
    if (process.platform === 'win32') {
      return [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', command]];
    }

    const shell =
      process.env.SHELL && existsSync(process.env.SHELL)
        ? process.env.SHELL
        : '/bin/sh';

    if (!this.useSeatbelt) return [shell, ['-c', command]];

    return [
      SEATBELT_BIN,
      seatbeltArgs(shell, command, this.mounts, this.network),
    ];
  }
}

function isRootPath(p: string): boolean {
  const norm = path.normalize(p);

  return norm === '.' || norm === './' || norm === '';
}
