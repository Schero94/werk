import {execFile} from 'node:child_process';
import {mkdtempSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

const run = promisify(execFile);

/** Files that commonly hold secrets: never put in a snapshot, even when git doesn't ignore them. */
export const SECRET_EXCLUDES = [
  '.env',
  '.env.*',
  '*.pem',
  '*.key',
  '*.p12',
  'id_rsa*',
  'id_ed25519*',
  '.npmrc',
  '.netrc',
];

/** Snapshots bigger than this (uncommitted files only) are skipped rather than bloating the repository. */
export const DEFAULT_MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024;

export const snapshotRef = (threadId: string): string => {
  if (!/^[\w-]{1,100}$/.test(threadId)) throw new Error('Invalid thread id.');

  return `refs/rokura/${threadId}`;
};

export interface SnapshotOptions {
  /** A folder inside the repository the thread works in. */
  dir: string;
  threadId: string;
  maxBytes?: number;
  /** Extra glob patterns to leave out, on top of `.gitignore` and `SECRET_EXCLUDES`. */
  exclude?: string[];
}

export type SnapshotResult =
  | {status: 'saved'; ref: string; commit: string; base: string}
  | {status: 'unchanged'; ref: string; commit: string; base: string}
  | {status: 'skipped'; reason: string};

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Rokura',
  GIT_AUTHOR_EMAIL: 'snapshots@rokura.invalid',
  GIT_COMMITTER_NAME: 'Rokura',
  GIT_COMMITTER_EMAIL: 'snapshots@rokura.invalid',
};

async function git(
  dir: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<string> {
  const {stdout} = await run('git', ['-C', dir, ...args], {
    env: {...process.env, ...env},
    maxBuffer: 64 * 1024 * 1024,
  });

  return stdout.trim();
}

async function tryGit(dir: string, args: string[]): Promise<string | null> {
  try {
    return await git(dir, args);
  } catch {
    return null;
  }
}

const pathspecs = (exclude: string[]) =>
  [...SECRET_EXCLUDES, ...exclude].map(p => `:(exclude,glob)**/${p}`);

/**
 * Saves the working tree of a thread's checkout, uncommitted and untracked files included, as a commit on
 * `refs/rokura/<thread>` whose parent is HEAD. The branch, the index and the files are left alone: it works on a
 * temporary index. `.gitignore`d files and likely secrets are left out.
 */
export async function snapshotThread({
  dir,
  threadId,
  maxBytes = DEFAULT_MAX_SNAPSHOT_BYTES,
  exclude = [],
}: SnapshotOptions): Promise<SnapshotResult> {
  const ref = snapshotRef(threadId);
  const root = await tryGit(dir, ['rev-parse', '--show-toplevel']);
  if (!root) return {status: 'skipped', reason: 'Not a git repository.'};
  const base = await tryGit(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (!base)
    return {status: 'skipped', reason: 'The repository has no commits yet.'};

  const changed = (
    await git(root, [
      'ls-files',
      '-z',
      '--modified',
      '--others',
      '--exclude-standard',
      '--',
      '.',
      ...pathspecs(exclude),
    ])
  )
    .split('\0')
    .filter(Boolean);

  let bytes = 0;

  for (const file of new Set(changed)) {
    try {
      bytes += statSync(join(root, file)).size;
    } catch {
      // Deleted since it was listed, or a deletion: nothing to store.
    }
  }

  if (bytes > maxBytes)
    return {
      status: 'skipped',
      reason: `Uncommitted files take ${Math.ceil(bytes / 1024 / 1024)} MB, over the ${Math.floor(maxBytes / 1024 / 1024)} MB limit.`,
    };

  const tmp = mkdtempSync(join(tmpdir(), 'rokura-snapshot-'));
  const index = {GIT_INDEX_FILE: join(tmp, 'index')};

  try {
    await git(root, ['read-tree', base], index);
    await git(root, ['add', '--all', '--', '.', ...pathspecs(exclude)], index);

    const tree = await git(root, ['write-tree'], index);

    const previous = await tryGit(root, [
      'rev-parse',
      '--verify',
      `${ref}^{commit}`,
    ]);

    if (previous) {
      const [prevTree, prevBase] = (
        await git(root, ['rev-parse', `${previous}^{tree}`, `${previous}^1`])
      ).split('\n');

      if (prevTree === tree && prevBase === base)
        return {status: 'unchanged', ref, commit: previous, base};
    }

    const commit = await git(
      root,
      [
        'commit-tree',
        tree,
        '-p',
        base,
        '-m',
        `Rokura snapshot of thread ${threadId}`,
      ],
      IDENTITY,
    );

    await git(root, ['update-ref', ref, commit]);

    return {status: 'saved', ref, commit, base};
  } finally {
    rmSync(tmp, {recursive: true, force: true});
  }
}

/** Pushes a thread's snapshot ref to a remote, replacing what's there. */
export async function pushSnapshot(
  dir: string,
  threadId: string,
  remote = 'origin',
): Promise<void> {
  const ref = snapshotRef(threadId);
  await git(dir, ['push', '--quiet', remote, `+${ref}:${ref}`]);
}

/** Fetches a thread's snapshot ref from a remote. Returns false when the remote has none. */
export async function fetchSnapshot(
  dir: string,
  threadId: string,
  remote = 'origin',
): Promise<boolean> {
  const ref = snapshotRef(threadId);

  return (
    (await tryGit(dir, ['fetch', '--quiet', remote, `+${ref}:${ref}`])) !== null
  );
}

/**
 * Checks a snapshot out into a new worktree at `target`: HEAD at the commit the snapshot was taken on, and the
 * snapshot's files as uncommitted changes, as the thread left them.
 */
export async function restoreSnapshot(
  dir: string,
  threadId: string,
  target: string,
): Promise<{base: string}> {
  const ref = snapshotRef(threadId);
  const commit = await git(dir, ['rev-parse', '--verify', `${ref}^{commit}`]);
  const base = await git(dir, ['rev-parse', `${commit}^1`]);
  await git(dir, ['worktree', 'add', '--quiet', '--detach', target, commit]);
  await git(target, ['reset', '--quiet', '--mixed', base]);

  return {base};
}

/** Deletes a thread's snapshot ref, e.g. when the thread is deleted. */
export async function dropSnapshot(
  dir: string,
  threadId: string,
): Promise<void> {
  await tryGit(dir, ['update-ref', '-d', snapshotRef(threadId)]);
}
