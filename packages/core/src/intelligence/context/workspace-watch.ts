import path from 'node:path';

import type {WorkspaceView} from '../../execution/sandbox.ts';
import type {NoteMoment, NoteSource} from './notes.ts';

const GIT_TIMEOUT_MS = 3_000;
/** Changed files tracked per folder; a tree with more is too busy to report file by file. */
const MAX_TRACKED = 500;
/** Files named in one note. */
const MAX_LISTED = 30;

/** A folder's git state: where HEAD is, and each changed file's status, size and modification time. */
interface FolderState {
  head?: string;
  files: Map<string, string>;
}

/** The workspace's git state by folder; folders outside git are left out. */
type WorkspaceState = Map<string, FolderState>;

/** The git state of each folder that's in a repository. Cheap enough to take at the end of every turn. */
async function workspaceState(sandbox: WorkspaceView): Promise<WorkspaceState> {
  const state: WorkspaceState = new Map();
  await Promise.all(
    sandbox.mounts.map(async m => {
      const folder = await folderState(sandbox, m.path);
      if (folder) state.set(m.name, folder);
    }),
  );

  return state;
}

/** How a note of changes starts: between turns, or while the agent was waiting for the model. */
const LEADS = {
  turn: 'Since your last turn, these changed outside this conversation (the user or another program did it, not you). Read files again before relying on what you saw of them earlier:',
  step: 'While you were working, these changed outside this conversation (the user or another program did it, not your tool calls). Read files again before relying on what you saw of them earlier:',
};

/**
 * What changed between two states, which the agent didn't do if none of its tools ran in between: a note, or
 * undefined when nothing did.
 */
function describeChanges(
  before: WorkspaceState,
  after: WorkspaceState,
  multi: boolean,
  moment: NoteMoment,
): string | undefined {
  const lines: string[] = [];
  let changed = 0;

  for (const [name, now] of after) {
    const was = before.get(name);
    if (!was) continue;
    const prefix = multi ? `${name}/` : '';
    const moved = was.head !== now.head;

    if (moved) {
      lines.push(
        `- ${prefix ? `${prefix}: ` : ''}HEAD moved from ${short(was.head)} to ${short(now.head)} (a commit, checkout, pull or reset)`,
      );
    }

    const paths = new Set([...was.files.keys(), ...now.files.keys()]);

    for (const p of [...paths].sort()) {
      const a = was.files.get(p);
      const b = now.files.get(p);
      if (a === b) continue;
      // After HEAD moved, files that are no longer changed were most likely committed; HEAD's line covers them.
      if (b === undefined && moved) continue;
      changed++;
      if (changed <= MAX_LISTED) lines.push(`- ${prefix}${p} (${describe(b)})`);
    }
  }

  if (changed > MAX_LISTED)
    lines.push(`- … and ${changed - MAX_LISTED} more files`);
  if (lines.length === 0) return undefined;

  return [LEADS[moment === 'turn' ? 'turn' : 'step'], ...lines].join('\n');
}

/** Least time between checks during a turn, so a busy tree isn't reported (or git run) on every step. */
const STEP_INTERVAL_MS = 30_000;

export interface WorkspaceWatch {
  source: NoteSource;
  /** When a turn ends: the next turn's start names what changed since. */
  snapshot(): Promise<void>;
  /**
   * Before a step's tools run: what changed since the last step's tools finished, which only the user or another
   * program can have done. Told with the step's results.
   */
  beforeTools(): Promise<void>;
  /** After a step's tools ran: where the next step's check starts, when one is due. */
  afterTools(): Promise<void>;
}

/**
 * What changed in the workspace that the agent didn't do. It's only ever compared across a stretch where none of
 * the agent's tools ran: between turns, and during a turn between one step's tools and the next's (at most every
 * `intervalMs`).
 */
export function workspaceWatch(
  sandbox: WorkspaceView,
  {intervalMs = STEP_INTERVAL_MS}: {intervalMs?: number} = {},
): WorkspaceWatch {
  const multi = sandbox.mounts.length > 1;
  const take = () => workspaceState(sandbox).catch(() => undefined);
  /** As the last turn ended. */
  let turnBase: WorkspaceState | undefined;
  /** As the last step's tools finished; cleared once the next tools run without a new one. */
  let stepBase: WorkspaceState | undefined;
  let lastStepCheck = 0;
  let pending: string | undefined;

  return {
    async snapshot() {
      turnBase = await take();
      stepBase = undefined;
      pending = undefined;
    },
    async beforeTools() {
      const base = stepBase;
      stepBase = undefined;
      if (!base) return;
      const now = await take();
      const text = now && describeChanges(base, now, multi, 'step');
      if (text) pending = pending ? `${pending}\n${text}` : text;
    },
    async afterTools() {
      if (Date.now() - lastStepCheck < intervalMs) return;
      lastStepCheck = Date.now();
      stepBase = await take();
    },
    source: {
      id: 'workspace',
      at: ['turn', 'step'],
      async check({moment}) {
        if (moment === 'step') {
          const text = pending;
          pending = undefined;

          return text ? {key: String(Date.now()), text} : undefined;
        }

        const base = turnBase;
        turnBase = undefined;
        const now = await workspaceState(sandbox);
        // The agent hasn't done anything yet this turn: where the first step's check starts.
        stepBase = now;
        lastStepCheck = Date.now();
        const text = base && describeChanges(base, now, multi, 'turn');

        return text ? {key: String(Date.now()), text} : undefined;
      },
    },
  };
}

async function folderState(
  sandbox: WorkspaceView,
  dir: string,
): Promise<FolderState | undefined> {
  // Rejects on a non-zero exit, like a failed lookup, so callers can treat both the same.
  const git = async (args: string[]) => {
    const r = await sandbox.run('git', ['--no-optional-locks', ...args], {
      cwd: dir,
      timeoutMs: GIT_TIMEOUT_MS,
      maxBuffer: 8 << 20,
    });

    if (r.exitCode !== 0)
      throw new Error(r.stderr.trim() || `git exited with code ${r.exitCode}`);

    return r;
  };

  let top: string;
  let status: string;

  try {
    const [[toplevel, prefix = ''], cached] = await Promise.all([
      git(['rev-parse', '--show-toplevel', '--show-prefix']).then(r =>
        r.stdout.split('\n'),
      ),
      cachesUntracked(sandbox, git),
    ]);

    top = toplevel!.trim();
    // git's untracked cache saves opening every folder in a large repository (~450ms to ~90ms on n8n), but it's used
    // only with the untracked mode set in config and no pathspec, so the folder is named only below the top, where
    // status walks just that folder anyway. With --no-optional-locks the cache is read, never saved; the app's own
    // status calls keep it up to date.
    status = (
      await git([
        ...(cached
          ? [
              '-c',
              'core.untrackedCache=true',
              '-c',
              'status.showUntrackedFiles=all',
              'status',
            ]
          : ['status', '--untracked-files=all']),
        '--porcelain=v1',
        '-z',
        ...(cached && !prefix.trim() ? [] : ['--', '.']),
      ])
    ).stdout;
  } catch {
    return undefined;
  }

  // An empty repository has no HEAD yet.
  const head = await git(['rev-parse', 'HEAD']).then(
    r => r.stdout.trim(),
    () => undefined,
  );

  const entries: {code: string; file: string}[] = [];
  const fields = status.split('\0');

  for (let i = 0; i < fields.length && entries.length < MAX_TRACKED; i++) {
    const field = fields[i]!;
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    entries.push({code, file: field.slice(3)});
    // A rename or copy is followed by the path it came from.
    if (code[0] === 'R' || code[0] === 'C') i++;
  }

  const files = new Map<string, string>();
  await Promise.all(
    entries.map(async ({code, file}) => {
      const abs = path.join(top, file);
      const rel = path.relative(dir, abs).split(path.sep).join('/');
      const s = await sandbox.stat(abs);
      const sig = s ? `${code}:${s.size}:${s.mtimeMs}` : `${code}:gone`;
      files.set(rel, sig);
    }),
  );

  return {head, files};
}

const untrackedCacheOk = new WeakMap<WorkspaceView, Promise<boolean>>();

/**
 * Whether the sandbox's git is 2.37 or later: the first that uses the untracked cache when every untracked file is
 * listed, and well past 2.31's fix to how the cache was sized in memory. Asked once per sandbox.
 */
function cachesUntracked(
  sandbox: WorkspaceView,
  git: (args: string[]) => Promise<{stdout: string}>,
): Promise<boolean> {
  let ok = untrackedCacheOk.get(sandbox);

  if (!ok) {
    ok = git(['--version']).then(
      r => {
        const m = /(\d+)\.(\d+)/.exec(r.stdout);

        return (
          !!m &&
          (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 37))
        );
      },
      () => false,
    );

    untrackedCacheOk.set(sandbox, ok);
  }

  return ok;
}

/** How a file stands now, from its signature; undefined when it's no longer changed. */
function describe(sig: string | undefined): string {
  if (sig === undefined)
    return 'no longer changed: committed, reverted or stashed';
  const code = sig.slice(0, 2);
  if (sig.endsWith(':gone') || code.includes('D')) return 'deleted';
  if (code === '??' || code.includes('A')) return 'new';

  return 'modified';
}

const short = (sha: string | undefined) => (sha ? sha.slice(0, 7) : 'nothing');
