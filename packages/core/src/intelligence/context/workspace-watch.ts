import path from 'node:path';

import type {WorkspaceView} from '../../execution/sandbox.ts';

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
export type WorkspaceState = Map<string, FolderState>;

/** The git state of each folder that's in a repository. Cheap enough to take at the end of every turn. */
export async function workspaceState(
  sandbox: WorkspaceView,
): Promise<WorkspaceState> {
  const state: WorkspaceState = new Map();
  await Promise.all(
    sandbox.mounts.map(async m => {
      const folder = await folderState(sandbox, m.path);
      if (folder) state.set(m.name, folder);
    }),
  );

  return state;
}

/**
 * What changed between two states, which the agent didn't do if it wasn't working in between: a note for the next
 * user message, or undefined when nothing did.
 */
export function describeChanges(
  before: WorkspaceState,
  after: WorkspaceState,
  multi: boolean,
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

  return [
    'Since your last turn, these changed outside this conversation (the user or another program did it, not you). Read files again before relying on what you saw of them earlier:',
    ...lines,
  ].join('\n');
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
    [top, status] = await Promise.all([
      git(['rev-parse', '--show-toplevel']).then(r => r.stdout.trim()),
      git([
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=all',
        '--',
        '.',
      ]).then(r => r.stdout),
    ]);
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
