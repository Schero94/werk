import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';

import type {CoreEvent} from '@n8n-loop/protocol';
import type {SharedChoice} from '@n8n-loop/protocol/host-api/inputs';
import type {SharedFile} from '@n8n-loop/protocol/host-api/types';

import {git} from './git';
import {locateFile} from './locate-file';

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
): Promise<{additions: number; deletions: number}> {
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
async function stage(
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

/**
 * The names in `git status --porcelain -z` output, relative to the top of the repository. A rename or copy gives its new
 * name and then its old, which comes in a field of its own. With -z nothing is quoted, so names with spaces, quotes or
 * non-ASCII characters come through as they are.
 */
export function porcelainNames(out: string): string[] {
  const names: string[] = [];
  const fields = out.split('\0');

  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i]!;
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    names.push(entry.slice(3));
    if (status.includes('R') || status.includes('C'))
      names.push(fields[++i] ?? '');
  }

  return names.filter(Boolean);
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
