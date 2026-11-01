import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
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
