import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {promisify} from 'node:util';

const run = promisify(execFile);

/**
 * The machine a repository lives on, as far as snapshots, turn diffs and rebuilds need it: git, file sizes and scratch
 * files. The laptop's is `localGit`; a cloud sandbox supplies its own, so the same code snapshots and rebuilds there.
 */
export interface GitHost {
  /** Runs git in `cwd` and returns its trimmed stdout; rejects when git exits non-zero. */
  git(
    cwd: string,
    args: readonly string[],
    env?: Record<string, string>,
  ): Promise<string>;
  /**
   * Like `git`, but stdout comes back untouched (porcelain output can start with a space), and a failure's message is
   * git's own stderr.
   */
  gitRaw(
    cwd: string,
    args: readonly string[],
    env?: Record<string, string>,
  ): Promise<string>;
  exists(abs: string): Promise<boolean>;
  /** The path with symlinks resolved, or the path itself when it can't be. */
  realpath(abs: string): Promise<string>;
  mkdir(abs: string): Promise<void>;
  /** A file's text, as UTF-8. */
  readFile(abs: string): Promise<string>;
  /** The size in bytes of a file, or undefined when nothing is there. */
  size(abs: string): Promise<number | undefined>;
  /** A path for a scratch file that nothing else uses. */
  tempPath(): string;
  writeFile(abs: string, data: string): Promise<void>;
  remove(abs: string): Promise<void>;
}

export const localGit: GitHost = {
  async git(cwd, args, env = {}) {
    const {stdout} = await run('git', ['-C', cwd, ...args], {
      env: {...process.env, ...env},
      maxBuffer: 256 * 1024 * 1024,
    });

    return stdout.trim();
  },
  async gitRaw(cwd, args, env) {
    try {
      const {stdout} = await run('git', [...args], {
        cwd,
        maxBuffer: 20 * 1024 * 1024,
        ...(env && {env: {...process.env, ...env}}),
      });

      return stdout;
    } catch (err) {
      const e = err as {
        stderr?: string;
        stdout?: string;
        code?: number | string;
        signal?: string;
      };

      // Some git failures print nothing, so say which command failed and how rather than repeating Node's own wording.
      const how = e.signal
        ? `was stopped by ${e.signal}`
        : `failed (exit ${e.code ?? 'unknown'})`;

      throw new Error(
        e.stderr?.trim() ||
          e.stdout?.trim() ||
          `git ${args.slice(0, 2).join(' ')} ${how} without saying why.`,
      );
    }
  },
  exists: async abs => existsSync(abs),
  async realpath(abs) {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  },
  async mkdir(abs) {
    mkdirSync(abs, {recursive: true});
  },
  readFile: async abs => readFileSync(abs, 'utf8'),
  async size(abs) {
    try {
      return statSync(abs).size;
    } catch {
      return undefined;
    }
  },
  tempPath: () => join(tmpdir(), `rokura-${randomUUID()}`),
  async writeFile(abs, data) {
    mkdirSync(dirname(abs), {recursive: true});
    writeFileSync(abs, data);
  },
  async remove(abs) {
    rmSync(abs, {recursive: true, force: true});
  },
};

export async function tryGit(
  host: GitHost,
  cwd: string,
  args: readonly string[],
): Promise<string | null> {
  try {
    return await host.git(cwd, args);
  } catch {
    return null;
  }
}
