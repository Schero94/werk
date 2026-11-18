import {execFile} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

import type {ResponsibilityProbe} from '@n8n-loop/protocol/host-api/factory-responsibility';

import {localRepos} from './git';

export interface CommandResult {
  ok: boolean;
  code: number | null;
  output: string;
  ms: number;
}

const OUTPUT_LIMIT = 200_000;
const DEFAULT_TIMEOUT_SEC = 600;

/** Runs a shell command in a folder, with its output and exit code; never throws. A command over its time is killed. */
export function runCommand(
  command: string,
  cwd: string,
  timeoutSec = DEFAULT_TIMEOUT_SEC,
): Promise<CommandResult> {
  const started = Date.now();

  return new Promise(resolve =>
    execFile(
      '/bin/sh',
      ['-c', command],
      {
        cwd,
        timeout: timeoutSec * 1000,
        maxBuffer: 20 * 1024 * 1024,
        env: {...process.env, CI: '1', FORCE_COLOR: '0'},
      },
      (err, stdout, stderr) => {
        const code =
          err && 'code' in err && typeof err.code === 'number' ? err.code : 0;

        const killed = !!err && 'killed' in err && err.killed;
        const output = `${stdout}${stderr}${killed ? `\n[timed out after ${timeoutSec}s]` : ''}`;

        resolve({
          ok: !err,
          code: err ? (killed ? null : code || 1) : 0,
          output:
            output.length > OUTPUT_LIMIT
              ? `…\n${output.slice(-OUTPUT_LIMIT)}`
              : output,
          ms: Date.now() - started,
        });
      },
    ),
  );
}

/** The ref probes check: the remote's default branch if there is one, else the local one, else HEAD. */
export async function mainRef(root: string): Promise<string> {
  const def = await localRepos.defaultBranch(root).catch(() => undefined);

  if (def) {
    await localRepos.git(root, ['fetch', 'origin', def]).catch(() => undefined);

    if (await localRepos.remoteBranchExists(root, `origin/${def}`))
      return `origin/${def}`;
    if (await localRepos.branchExists(root, def)) return def;
  }

  for (const b of ['main', 'master'])
    if (await localRepos.branchExists(root, b)) return b;

  return 'HEAD';
}

/**
 * A checkout of `ref`, detached, that is the same folder each time so installed dependencies stay: made on first use,
 * moved to `ref` and cleaned of anything tracked or untracked-but-not-ignored on every use after.
 */
export async function cleanTree(
  root: string,
  dir: string,
  ref: string,
): Promise<string> {
  if (existsSync(join(dir, '.git'))) {
    await localRepos.git(dir, ['checkout', '--detach', '-f', '-q', ref]);
    await localRepos.git(dir, ['clean', '-fdq']);

    return dir;
  }

  mkdirSync(dirname(dir), {recursive: true});
  await localRepos.git(root, ['worktree', 'add', '--detach', '-f', dir, ref]);

  return dir;
}

export interface ProbeResult {
  probe: ResponsibilityProbe;
  ok: boolean;
  output: string;
  ms: number;
}

/** Runs the setup command (when there is one), then every probe, in a folder. A failing setup fails every probe. */
export async function runProbes(
  dir: string,
  probes: ResponsibilityProbe[],
  setup?: string,
): Promise<ProbeResult[]> {
  if (setup) {
    const s = await runCommand(setup, dir);

    if (!s.ok)
      return probes.map(probe => ({
        probe,
        ok: false,
        output: `Setup failed: ${setup}\n${s.output}`,
        ms: s.ms,
      }));
  }

  const results: ProbeResult[] = [];

  for (const probe of probes) {
    const r = await runCommand(probe.command, dir, probe.timeoutSec);
    results.push({probe, ok: r.ok, output: r.output, ms: r.ms});
  }

  return results;
}

/** Saves a failing probe's log under the data folder and gives its path. */
export function saveEvidence(
  base: string,
  stamp: number,
  name: string,
  output: string,
): string {
  const file = join(
    base,
    `${stamp}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.txt`,
  );

  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, output);

  return file;
}

/** The tail of a log, for a goal or a signal's summary. */
export function tail(output: string, lines = 40): string {
  return output.trimEnd().split('\n').slice(-lines).join('\n');
}
