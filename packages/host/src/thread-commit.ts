import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {lstat, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';

import type {CoreEvent} from '@n8n-loop/protocol';
import type {SharedChoice} from '@n8n-loop/protocol/host-api/inputs';
import type {LineCount, SharedFile} from '@n8n-loop/protocol/host-api/types';

import {git} from './git';
import {locateFile} from './locate-file';
import {mapLimit} from './map-limit';

interface Folder {
  name: string;
  path: string;
}

/** One change a thread's agent made to a file with its editing tools. */
export type Edit =
  | {kind: 'write'}
  | {kind: 'edit'; old: string; new: string; all: boolean};

/** A thread's edits to one file, by the path its tool call gave. */
export interface PathEdits {
  path: string;
  edits: Edit[];
}

/**
 * A thread whose edits might overlap with the committing thread's. Only its edits are kept, which are a small part of
 * its events, so they can be cached instead of reading the whole thread again.
 */
export interface OtherThread {
  id: string;
  title: string;
  edits: PathEdits[];
}

/** A file to commit: all of it as it is on disk, or `content`, which holds just the thread's own edits. */
interface Planned {
  path: string;
  rel: string;
  content: string | null;
}

/** Every successful edit_file, multi_edit and write_file call in a thread's events, in order, by absolute path. */
export function threadEdits(
  folders: Folder[],
  events: readonly CoreEvent[],
): Map<string, Edit[]> {
  return resolveEdits(folders, editsIn(events));
}

/** Every successful edit_file, multi_edit and write_file call in a thread's events, in order, by the path it gave. */
export function editsIn(events: readonly CoreEvent[]): PathEdits[] {
  const ok = new Set(
    events.flatMap(e => (e.type === 'tool.finished' && e.ok ? [e.callId] : [])),
  );

  const out: PathEdits[] = [];

  for (const e of events) {
    if (e.type !== 'tool.started' || !ok.has(e.callId)) continue;
    const input = e.input as Record<string, unknown> | null;
    if (!input || typeof input !== 'object' || typeof input.path !== 'string')
      continue;
    const edits: Edit[] = [];
    if (e.tool === 'write_file') edits.push({kind: 'write'});
    else if (e.tool === 'edit_file') pushEdit(edits, input);
    else if (e.tool === 'multi_edit' && Array.isArray(input.edits))
      for (const x of input.edits) pushEdit(edits, x);
    if (edits.length > 0) out.push({path: input.path, edits});
  }

  return out;
}

/** The edits by absolute path, leaving out paths outside the folders. */
function resolveEdits(
  folders: Folder[],
  edits: PathEdits[],
): Map<string, Edit[]> {
  const byFile = new Map<string, Edit[]>();

  for (const {path, edits: list} of edits) {
    const file = locateFile(folders, path);
    if (!file) continue;
    byFile.set(file.absolute, [...(byFile.get(file.absolute) ?? []), ...list]);
  }

  return byFile;
}

function pushEdit(edits: Edit[], input: unknown): void {
  if (!input || typeof input !== 'object') return;
  const {old_string, new_string, replace_all} = input as Record<
    string,
    unknown
  >;

  if (
    typeof old_string !== 'string' ||
    !old_string ||
    typeof new_string !== 'string'
  )
    return;
  edits.push({
    kind: 'edit',
    old: old_string,
    new: new_string,
    all: replace_all === true,
  });
}

/**
 * The file as it would be with only these edits made to `head`, or null when that can't be worked out: the thread
 * wrote the whole file, or an edit doesn't match because it was made on top of someone else's change. Edits that an
 * earlier commit already took are recognised and skipped, as are ones the thread itself reworked later: when HEAD
 * holds only the later edit's result, the earlier one's text is gone from it.
 */
export function ownVersion(head: string, edits: Edit[]): string | null {
  let text = head;

  for (const [i, e] of edits.entries()) {
    if (e.kind === 'write') return null;
    const count = text.split(e.old).length - 1;
    // Already in: its new text is there, and its old text isn't, or only as part of the new.
    if (text.includes(e.new) && (count === 0 || e.new.includes(e.old)))
      continue;
    if (count === 0 && reworkedLater(e.new, edits.slice(i + 1))) continue;
    if (count === 0 || (count > 1 && !e.all)) return null;
    text = e.all
      ? text.split(e.old).join(e.new)
      : text.replace(e.old, () => e.new);
  }

  return text;
}

/** Whether a later edit of the thread's changed the text this edit wrote, so the later one speaks for both. */
function reworkedLater(written: string, later: Edit[]): boolean {
  return later.some(
    l =>
      l.kind === 'edit' && (l.old.includes(written) || written.includes(l.old)),
  );
}

/** A shared file, with what's needed to commit only the thread's part of it. */
interface SharedDetail extends SharedFile {
  /** The file at HEAD, and with only this thread's edits; `own` is null when they can't be told apart. */
  head: string;
  own: string | null;
}

/**
 * The thread's changed files that other threads edited too and that hold changes beyond the thread's own. A file only
 * this thread edited is never shared, even when it differs from the thread's edits, e.g. after the agent ran a
 * formatter, so those changes are committed with it.
 *
 * A shared file is only split when the edits account for all of it: this thread's on top of HEAD, then the other
 * threads' on top of that, must give the file on disk. Anything nobody's edits explain, such as a formatter's changes
 * or edits missing from a thread's history, would otherwise be left out of a commit that then doesn't build, so the
 * whole file is committed instead.
 */
export async function sharedFiles(
  folders: Folder[],
  paths: string[],
  events: readonly CoreEvent[],
  others: OtherThread[],
): Promise<SharedDetail[]> {
  const byOthers = new Map<
    string,
    {threads: {id: string; title: string}[]; edits: Edit[]}
  >();

  for (const t of others) {
    for (const [file, edits] of resolveEdits(folders, t.edits)) {
      const entry = byOthers.get(file) ?? {threads: [], edits: []};
      entry.threads.push({id: t.id, title: t.title});
      entry.edits.push(...edits);
      byOthers.set(file, entry);
    }
  }

  if (byOthers.size === 0) return [];
  const mine = threadEdits(folders, events);
  const out: SharedDetail[] = [];

  for (const path of paths) {
    const file = locateFile(folders, path);
    const theirs = file && byOthers.get(file.absolute);
    // A deleted file has nothing of anyone's left to tell apart.
    if (!file || !theirs || !existsSync(file.absolute)) continue;
    const head = (await headText(file.root, file.absolute)) ?? '';
    const disk = readFileSync(file.absolute, 'utf8');
    const own = ownVersion(head, mine.get(file.absolute) ?? []);
    if (own !== null && own === disk) continue;
    const separable = own !== null && ownVersion(own, theirs.edits) === disk;
    out.push({
      path,
      threads: theirs.threads,
      separable,
      head,
      own: separable ? own : null,
    });
  }

  return out;
}

/**
 * The file as it would be with only this thread's edits made to `head`, for showing the thread its own changes when
 * other threads in the checkout edited the same file. Null when nobody else touched it, or when the thread's part
 * can't be told apart (it wrote the whole file, or its edits no longer match), so the caller shows the file on disk.
 */
export function ownFileText(
  folders: Folder[],
  absolute: string,
  head: string,
  events: readonly CoreEvent[],
  others: OtherThread[],
): string | null {
  const touched = others.some(t =>
    resolveEdits(folders, t.edits).has(absolute),
  );

  if (!touched) return null;
  const edits = threadEdits(folders, events).get(absolute);
  if (!edits?.length) return null;

  return ownVersion(head, edits);
}

/** Lines added and removed between two texts, as git counts them. */
export async function textNumstat(
  original: string,
  modified: string,
): Promise<{additions: number; deletions: number; binary?: true}> {
  const dir = tmpdir();
  const a = join(dir, `rokura-${randomUUID()}-a`);
  const b = join(dir, `rokura-${randomUUID()}-b`);
  writeFileSync(a, original);
  writeFileSync(b, modified);

  try {
    // --no-index exits 1 when the files differ; git() then puts the output in the error's message.
    const out = await git(dir, ['diff', '--no-index', '--numstat', a, b]).catch(
      (err: Error) => err.message,
    );

    const [added, removed] = out.split('\t');
    // git counts a binary file's lines as "-".
    if (added === '-') return {additions: 0, deletions: 0, binary: true};

    return {additions: Number(added) || 0, deletions: Number(removed) || 0};
  } finally {
    rmSync(a, {force: true});
    rmSync(b, {force: true});
  }
}

/**
 * Of the thread's uncommitted paths, those holding none of its own changes any more: every edit it made is in HEAD,
 * and another thread edited the file, so what's left is theirs. Other threads are only read when a file qualifies.
 */
export async function othersOnly(
  folders: Folder[],
  paths: string[],
  events: readonly CoreEvent[],
  others: () => OtherThread[],
): Promise<Set<string>> {
  const mine = threadEdits(folders, events);
  const files = paths.flatMap(path => {
    const file = locateFile(folders, path);
    const edits = file && mine.get(file.absolute);

    return file && edits?.length && existsSync(file.absolute)
      ? [{path, ...file, edits}]
      : [];
  });

  const heads = await headTexts(files);
  const candidates: typeof files = [];

  for (const f of files) {
    // A turn of the event loop per file, so thousands of replays don't hold up the host in Electron's main process.
    await nextTurn();
    const head = heads.get(f.absolute);
    if (head !== undefined && ownVersion(head, f.edits) === head)
      candidates.push(f);
  }

  if (candidates.length === 0) return new Set();
  const touched = new Set(
    others().flatMap(t => [...resolveEdits(folders, t.edits).keys()]),
  );

  return new Set(
    candidates.filter(c => touched.has(c.absolute)).map(c => c.path),
  );
}

/**
 * Files' text at HEAD by absolute path, with one git process per folder rather than one per file: a thread can touch
 * thousands of files, and starting git can take 100 ms. A file HEAD doesn't have, or a folder outside git, is left out.
 */
export async function headTexts(
  files: {root: string; absolute: string}[],
): Promise<Map<string, string>> {
  const byRoot = new Map<string, string[]>();

  for (const {root, absolute} of files) {
    const list = byRoot.get(root) ?? [];
    list.push(absolute);
    byRoot.set(root, list);
  }

  const out = new Map<string, string>();

  await Promise.all(
    [...byRoot].map(async ([root, all]) => {
      // cat-file reads one name per line, so a path with a newline in it can't be asked for.
      const absolutes = all.filter(a => !a.includes('\n'));
      const texts = await catFile(
        root,
        absolutes.map(a => `HEAD:./${toRel(root, a)}`),
      ).catch(() => []);

      absolutes.forEach((absolute, i) => {
        const text = texts[i];
        if (typeof text === 'string') out.set(absolute, text);
      });
    }),
  );

  return out;
}

/** A file's text at HEAD and in the index, "" where git has none. */
export async function headAndIndex(
  root: string,
  absolute: string,
): Promise<[string, string]> {
  const rel = toRel(root, absolute);
  const [head, index] = await catFile(root, [`HEAD:./${rel}`, `:./${rel}`]);

  return [head ?? '', index ?? ''];
}

/** Each named file's content from one `git cat-file --batch`, in order; null for a name git has no file for. */
function catFile(root: string, names: string[]): Promise<(string | null)[]> {
  if (names.length === 0) return Promise.resolve([]);

  return new Promise((resolve, reject) => {
    const child = spawn(
      'git',
      ['cat-file', '--batch=%(objecttype) %(objectsize)'],
      {cwd: root},
    );

    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    // Outside a repository git exits before reading its input; the exit code reports that, not the broken pipe.
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0)
        return reject(new Error(`git cat-file exited with ${code}`));
      const out = Buffer.concat(chunks);
      let at = 0;

      resolve(
        names.map(() => {
          const end = out.indexOf(10, at);
          // "blob 12" then the content and a newline; a name it can't find is echoed back with "missing".
          const header = /^(\w+) (\d+)$/.exec(out.toString('utf8', at, end));
          at = end + 1;
          if (!header) return null;
          const size = Number(header[2]);
          const text = out.toString('utf8', at, at + size);
          at += size + 1;

          return header[1] === 'blob' ? text : null;
        }),
      );
    });

    child.stdin.end(names.map(n => `${n}\n`).join(''));
  });
}

/** The file's text at HEAD, or null when it isn't there. */
async function headText(
  root: string,
  absolute: string,
): Promise<string | null> {
  try {
    return await git(root, ['show', `HEAD:./${toRel(root, absolute)}`]);
  } catch {
    return null;
  }
}

const toRel = (root: string, absolute: string) =>
  relative(root, absolute).split('\\').join('/');

/** What to commit in each folder, by its root, following `choice` for shared files. */
export function plan(
  folders: Folder[],
  paths: string[],
  shared: SharedDetail[],
  choice: SharedChoice,
): Map<string, Planned[]> {
  const byPath = new Map(shared.map(s => [s.path, s]));
  const byRoot = new Map<string, Planned[]>();

  for (const path of paths) {
    const file = locateFile(folders, path);
    if (!file) continue;
    const s = byPath.get(path);
    if (s && choice === 'skip') continue;
    let content: string | null = null;

    if (s && choice === 'own' && s.own !== null) {
      // Everything left in it is someone else's.
      if (s.own === s.head) continue;
      content = s.own;
    }

    const rel = toRel(file.root, file.absolute);
    byRoot.set(file.root, [
      ...(byRoot.get(file.root) ?? []),
      {path, rel, content},
    ]);
  }

  return byRoot;
}

/**
 * Puts the files into an index: whole ones as they are on disk, deletions included, and partial ones as their own
 * content, with the file's mode.
 */
export async function stage(
  root: string,
  files: Planned[],
  env?: Record<string, string>,
): Promise<void> {
  const whole = files.filter(f => f.content === null).map(f => f.rel);

  if (whole.length) {
    // One path git doesn't know, and that no longer exists, fails the whole call; then go one by one.
    await git(root, ['add', '-A', '--', ...whole], env).catch(async () => {
      for (const rel of whole)
        await git(root, ['add', '-A', '--', rel], env).catch(() => undefined);
    });
  }

  for (const f of files) {
    if (f.content === null) continue;
    const blob = join(tmpdir(), `rokura-blob-${randomUUID()}`);
    writeFileSync(blob, f.content);

    try {
      const sha = (
        await git(root, ['hash-object', '-w', `--path=${f.rel}`, blob])
      ).trim();

      const known = (
        await git(root, ['ls-files', '-s', '--', f.rel], env)
      ).split(' ')[0];

      const mode =
        known ||
        (statSync(join(root, f.rel)).mode & 0o111 ? '100755' : '100644');

      await git(
        root,
        ['update-index', '--add', '--cacheinfo', `${mode},${sha},${f.rel}`],
        env,
      );
    } finally {
      rmSync(blob, {force: true});
    }
  }
}

const locks = new Map<string, Promise<unknown>>();

/**
 * Runs git work on a folder's repository one at a time, so two threads committing at once don't trip over each other's
 * index lock. Git commands the agents run themselves aren't covered.
 */
export function serially<T>(root: string, work: () => Promise<T>): Promise<T> {
  const run = (locks.get(root) ?? Promise.resolve())
    .catch(() => undefined)
    .then(work);

  const settled = run.catch(() => undefined);
  locks.set(root, settled);
  void settled.then(() => locks.get(root) === settled && locks.delete(root));

  return run;
}

/**
 * Commits the files in a scratch index that starts from HEAD, so whatever else is staged stays out and partial files
 * commit just their own part. Hooks run as usual. Afterwards the real index catches up for those files, leaving
 * anything of other threads' in them unstaged. Returns false when there was nothing to commit.
 */
export async function commitFiles(
  root: string,
  files: Planned[],
  message: string,
): Promise<boolean> {
  const index = join(tmpdir(), `rokura-index-${randomUUID()}`);
  const env = {GIT_INDEX_FILE: index};

  try {
    const head = (
      await git(root, ['rev-parse', '-q', '--verify', 'HEAD^{tree}']).catch(
        () => '',
      )
    ).trim();

    await git(
      root,
      head ? ['read-tree', 'HEAD'] : ['read-tree', '--empty'],
      env,
    );

    await stage(root, files, env);
    const tree = (await git(root, ['write-tree'], env)).trim();
    if (tree === head) return false;
    await git(root, ['commit', '-q', '-m', message], env);
  } finally {
    rmSync(index, {force: true});
  }

  await git(root, ['reset', '-q', '--', ...files.map(f => f.rel)]).catch(
    () => undefined,
  );

  return true;
}

/**
 * Puts files back as they are at HEAD, and deletes the ones HEAD lacks. `rels` are relative to the folder, and must be
 * files git lists as changed, so nothing ignored is ever deleted.
 */
export async function discardFiles(
  root: string,
  rels: string[],
): Promise<void> {
  // ls-tree takes and prints paths relative to the folder, like `rels`. No HEAD yet means none are tracked.
  const tracked = (
    await git(root, [
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      'HEAD',
      '--',
      ...rels,
    ]).catch(() => '')
  )
    .split('\0')
    .filter(Boolean);

  const known = new Set(tracked);
  const fresh = rels.filter(rel => !known.has(rel));
  if (tracked.length) await git(root, ['checkout', 'HEAD', '--', ...tracked]);
  if (fresh.length === 0) return;
  await git(root, ['rm', '--cached', '-q', '--ignore-unmatch', '--', ...fresh]);
  for (const rel of fresh) rmSync(join(root, rel), {force: true});
}

/** The files' names relative to the top of the repository, mapped to their paths as the agent wrote them. */
async function topNames(
  root: string,
  files: Planned[],
): Promise<Map<string, string>> {
  const prefix = (await git(root, ['rev-parse', '--show-prefix'])).trim();

  return new Map(files.map(f => [prefix + f.rel, f.path]));
}

/**
 * What's staged in the folder's repository besides these files, relative to its top. A plain `git commit` by the agent
 * would take it too.
 */
export async function otherStaged(
  root: string,
  files: Planned[],
): Promise<string[]> {
  const ours = await topNames(root, files);

  return (await stagedNames(root)).filter(name => !ours.has(name));
}

/**
 * Stages the files in the real index for the agent to commit, and returns what ended up staged: the files' paths as the
 * agent wrote them, then anything else that was staged already, which `others` either keeps for the commit or unstages.
 */
export async function stageFiles(
  root: string,
  files: Planned[],
  others: 'include' | 'unstage' = 'include',
): Promise<string[]> {
  const ours = await topNames(root, files);
  const extra = await otherStaged(root, files);

  if (others === 'unstage' && extra.length) {
    const specs = extra.map(name => `:(top)${name}`);
    const hasHead = Boolean(
      await git(root, ['rev-parse', '-q', '--verify', 'HEAD']).catch(() => ''),
    );

    // Only the index changes; the files on disk keep their changes.
    await git(
      root,
      hasHead
        ? ['reset', '-q', '--', ...specs]
        : ['rm', '--cached', '-q', '--', ...specs],
    );
  }

  await stage(root, files);

  return (await stagedNames(root)).flatMap(name => {
    const path = ours.get(name);
    if (path) return [path];

    return others === 'include' ? [name] : [];
  });
}

/** Staged files, relative to the top of the repository. */
async function stagedNames(root: string): Promise<string[]> {
  // Before the first commit there's no HEAD to compare with; everything in the index is staged.
  const args = (await git(root, ['rev-parse', '-q', '--verify', 'HEAD']).catch(
    () => '',
  ))
    ? ['diff', '--cached', '--name-only', '--no-renames']
    : ['ls-files', '--full-name'];

  return (await git(root, args).catch(() => '')).split('\n').filter(Boolean);
}

/** A `git diff --name-status` letter's status: added (staged, or intent-to-add when unstaged), deleted, or else modified. */
const LETTER_STATUS = {A: 'new', D: 'deleted'} as const;

/** What's staged in the folder's real index, by path relative to the folder: whether each file has unstaged changes too, and its staged lines. */
export async function indexedFiles(root: string): Promise<
  {
    rel: string;
    status: 'new' | 'modified' | 'deleted';
    partial: boolean;
    lines: LineCount | null;
  }[]
> {
  const [staged, unstaged, counts] = await Promise.all([
    git(root, [
      'diff',
      '--cached',
      '--name-status',
      '--no-renames',
      '-z',
      '--relative',
    ]),
    git(root, ['diff', '--name-only', '-z', '--relative']),
    git(root, ['diff', '--cached', ...NUMSTAT]).then(numstat),
  ]);

  const partial = new Set(unstaged.split('\0').filter(Boolean));
  const fields = staged.split('\0').filter(Boolean);
  const out: Awaited<ReturnType<typeof indexedFiles>> = [];

  // Name-status prints a letter, then the path.
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [letter, rel] = fields.slice(i, i + 2) as [
      keyof typeof LETTER_STATUS,
      string,
    ];

    out.push({
      rel,
      status: LETTER_STATUS[letter] ?? 'modified',
      partial: partial.has(rel),
      lines: counts.get(rel) ?? null,
    });
  }

  return out;
}

/** The folder's changes git hasn't staged, by path relative to the folder, with their lines: edited, deleted and untracked files, gitignored ones left out. */
export async function workingFiles(root: string): Promise<
  {
    rel: string;
    status: 'new' | 'modified' | 'deleted';
    lines: LineCount | null;
  }[]
> {
  const [changed, untracked, counts] = await Promise.all([
    git(root, ['diff', '--name-status', '--no-renames', '-z', '--relative']),
    untrackedFiles(root),
    git(root, ['diff', ...NUMSTAT]).then(numstat),
  ]);

  const fields = changed.split('\0').filter(Boolean);
  const out: Awaited<ReturnType<typeof workingFiles>> = [];

  // Name-status prints a letter, then the path.
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [letter, rel] = fields.slice(i, i + 2) as [
      keyof typeof LETTER_STATUS,
      string,
    ];

    out.push({
      rel,
      status: LETTER_STATUS[letter] ?? 'modified',
      lines: counts.get(rel) ?? null,
    });
  }

  const added = await untrackedLines(root, untracked);
  untracked.forEach((rel, i) =>
    out.push({
      rel,
      status: 'new',
      lines: added[i] == null ? null : {additions: added[i], deletions: 0},
    }),
  );

  return out;
}

/** `git diff` arguments for per-file line counts under the folder, named relative to it. */
const NUMSTAT = ['--numstat', '--no-renames', '-z', '--relative'];

/** Line counts by path from `git diff --numstat -z --no-renames`; binary files, counted as `-`, are left out. */
function numstat(out: string): Map<string, LineCount> {
  const counts = new Map<string, LineCount>();

  for (const record of out.split('\0')) {
    const [added, removed, ...path] = record.split('\t');
    if (path.length && added !== '-')
      counts.set(path.join('\t'), {
        additions: Number(added),
        deletions: Number(removed),
      });
  }

  return counts;
}

/** The folder's untracked files, gitignored ones left out, relative to it. */
async function untrackedFiles(root: string): Promise<string[]> {
  const out = await git(root, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ]);

  return out.split('\0').filter(Boolean);
}

/** Bigger untracked files aren't read to count their lines. */
const MAX_COUNTED_BYTES = 2 * 1024 * 1024;

/**
 * The lines in each of these untracked files, counted like git would add them: null for a binary file, a folder, or
 * one too big to read.
 */
function untrackedLines(root: string, rels: string[]) {
  // shortcut: reads every untracked file on each call; cache by size and mtime if checkouts with thousands of them lag.
  return mapLimit(rels, 8, async rel => {
    try {
      const file = join(root, rel);
      const info = await lstat(file);
      // git diffs a symlink as one line: its target.
      if (info.isSymbolicLink()) return 1;
      if (!info.isFile() || info.size > MAX_COUNTED_BYTES) return null;
      const text = await readFile(file);
      // git's own test for binary: a NUL byte near the start.
      if (text.subarray(0, 8000).includes(0)) return null;
      let lines = 0;
      for (let i = text.indexOf(10); i !== -1; i = text.indexOf(10, i + 1))
        lines++;

      // A last line without a newline still counts.
      return text.length && text.at(-1) !== 10 ? lines + 1 : lines;
    } catch {
      return null; // Gone since git listed it.
    }
  });
}

/**
 * Lines added and removed on the branch since it left `base`, including changes not committed yet and untracked
 * files, under the folder. Null when the branch and `base` share no history.
 */
export async function branchLines(
  root: string,
  base: string,
): Promise<LineCount | null> {
  const fork = await git(root, ['merge-base', base, 'HEAD']).catch(() => '');
  if (!fork.trim()) return null;

  const [diff, untracked] = await Promise.all([
    git(root, ['diff', '--numstat', '-M', '--relative', fork.trim(), '--']),
    untrackedFiles(root),
  ]);

  // Without -z each line is `added<TAB>removed<TAB>path`, with `-` for binary files.
  const total = {additions: 0, deletions: 0};

  for (const line of diff.split('\n')) {
    const [added, removed] = line.split('\t');
    total.additions += Number(added) || 0;
    total.deletions += Number(removed) || 0;
  }

  for (const n of await untrackedLines(root, untracked))
    total.additions += n ?? 0;

  return total;
}

/** Takes files out of the index, whether or not there is a HEAD yet; the files on disk keep their changes. */
export async function unstageFiles(
  root: string,
  rels: string[],
): Promise<void> {
  const hasHead = Boolean(
    await git(root, ['rev-parse', '-q', '--verify', 'HEAD']).catch(() => ''),
  );

  await git(
    root,
    hasHead
      ? ['reset', '-q', '--', ...rels]
      : ['rm', '--cached', '-q', '--ignore-unmatch', '--', ...rels],
  );
}
