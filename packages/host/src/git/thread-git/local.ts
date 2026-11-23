import {existsSync, readFileSync} from 'node:fs';
import {join, relative} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';

import type {CoreEvent} from '@n8n-loop/protocol';
import type {SharedChoice} from '@n8n-loop/protocol/host-api/inputs';
import type {
  AgentStaging,
  BranchLog,
  BranchPr,
  FileDiff,
  GitState,
  SharedFile,
} from '@n8n-loop/protocol/host-api/types';

import {locateFile} from '../../locate-file';
import {mapLimit} from '../../map-limit';
import {branchPr} from '../branch-pr';
import {
  currentBranch,
  defaultBranch,
  git,
  hasUpstream,
  isRepo,
  localRepos,
} from '../git';
import type {GitLocks} from '../git-locks';
import {
  type LineCounts,
  LOG_FORMAT,
  lineCounts,
  parseLog,
  parseNumstat,
} from '../parse';
import {
  commitFiles,
  discardFiles,
  headTexts,
  type OtherThread,
  otherStaged,
  othersOnly,
  ownFileText,
  plan,
  porcelainNames,
  sharedFiles,
  stageFiles,
  textNumstat,
} from '../thread-commit';
import {asError, DIFF_CONCURRENCY, type ThreadGit} from './thread-git';

export interface Folder {
  name: string;
  path: string;
}

/** What a local thread's git needs to know about the thread, read when it's needed. */
export interface LocalThread {
  /** The project folders the thread works in. */
  folders: Folder[];
  /** The thread's events so far, to tell its edits from other threads'. */
  events: () => readonly CoreEvent[];
  /** The other threads working in the same checkout. */
  others: () => OtherThread[];
  /** Serializes git work that writes to a repository. */
  locks: Pick<GitLocks, 'repo'>;
}

/**
 * A local thread's git, in a checkout other threads may be working in too: their changes to the same files are told
 * apart where they can be, and left alone where they can't.
 */
export class LocalThreadGit implements ThreadGit {
  constructor(private readonly thread: LocalThread) {}

  private get folders(): Folder[] {
    return this.thread.folders;
  }

  /**
   * Where the thread's files stand in git. A file whose changes are all another thread's now, after this thread's part
   * of it was committed, isn't the thread's to commit any more, so it isn't listed.
   */
  async state(paths: string[]): Promise<GitState> {
    const state = await gitState(this.folders, paths);
    const theirs = await othersOnly(
      this.folders,
      state.uncommittedPaths,
      this.thread.events(),
      this.thread.others,
    );

    if (theirs.size === 0) return state;

    return {
      ...state,
      uncommitted: state.uncommitted - theirs.size,
      uncommittedPaths: state.uncommittedPaths.filter(p => !theirs.has(p)),
    };
  }

  async commit(
    paths: string[],
    message: string,
    choice: SharedChoice,
  ): Promise<GitState> {
    const byRoot = plan(
      this.folders,
      paths,
      await this.sharedDetail(paths),
      choice,
    );

    let committed = false;

    for (const [root, files] of byRoot) {
      if (!(await isRepo(root))) continue;
      if (
        await this.thread.locks.repo(root, () =>
          commitFiles(root, files, message),
        )
      )
        committed = true;
    }

    if (!committed) throw new Error('There is nothing to commit.');

    return this.state(paths);
  }

  async shared(paths: string[]): Promise<SharedFile[]> {
    return (await this.sharedDetail(paths)).map(
      ({path, threads, separable}) => ({path, threads, separable}),
    );
  }

  async stage(
    paths: string[],
    choice: SharedChoice,
    others: 'include' | 'unstage' | undefined,
  ): Promise<AgentStaging> {
    const byRoot = plan(
      this.folders,
      paths,
      await this.sharedDetail(paths),
      choice,
    );

    const repos: [string, Parameters<typeof stageFiles>[1]][] = [];
    for (const [root, files] of byRoot)
      if (await isRepo(root)) repos.push([root, files]);

    // Ask before anything is staged, so going back leaves the index as it was.
    if (!others) {
      const extra = (
        await Promise.all(
          repos.map(([root, files]) => otherStaged(root, files)),
        )
      ).flat();

      if (extra.length) return {staged: [], otherStaged: [...new Set(extra)]};
    }

    const staged: string[] = [];

    for (const [root, files] of repos) {
      staged.push(
        ...(await this.thread.locks.repo(root, () =>
          stageFiles(root, files, others),
        )),
      );
    }

    if (staged.length === 0) throw new Error('There is nothing to commit.');

    return {staged, otherStaged: []};
  }

  async push(paths: string[]): Promise<GitState> {
    for (const f of this.folders) {
      if (!(await isRepo(f.path)) || (await unpushed(f.path)) === 0) continue;

      if (await hasUpstream(f.path)) await git(f.path, ['push']);
      else {
        const remote = (await git(f.path, ['remote'])).split('\n')[0]?.trim();
        if (!remote) throw new Error(`${f.name} has no remote to push to.`);
        await git(f.path, ['push', '-u', remote, 'HEAD']);
      }
    }

    return this.state(paths);
  }

  async discard(paths: string[]): Promise<string[]> {
    // Discarding a file other threads changed too would lose their work.
    const skipped = (await this.sharedDetail(paths)).map(s => s.path);
    const rest = paths.filter(p => !skipped.includes(p));

    for (const [root, files] of plan(this.folders, rest, [], 'all')) {
      // Outside git there is nothing to go back to.
      if (!(await isRepo(root))) {
        skipped.push(...files.map(f => f.path));
        continue;
      }

      const changed = await changedFiles(root);
      const rels = files.map(f => f.rel).filter(rel => changed?.has(rel));
      if (rels.length)
        await this.thread.locks.repo(root, () => discardFiles(root, rels));
    }

    return skipped;
  }

  async branchLog(): Promise<BranchLog | null> {
    // shortcut: only the first repository's branch; a thread over several repositories shows one.
    for (const f of this.folders)
      if (await isRepo(f.path)) return branchLog(f.path);

    return null;
  }

  async branchPr(): Promise<BranchPr | null> {
    for (const f of this.folders) {
      if (!(await isRepo(f.path))) continue;
      const [branch, base] = await Promise.all([
        currentBranch(f.path),
        defaultBranch(f.path),
      ]);

      // The default branch is what pull requests go into, not where one comes from.
      return branch && branch !== base ? branchPr(f.path, branch) : null;
    }

    return null;
  }

  async diff(path: string): Promise<FileDiff> {
    return this.fileDiff(
      path,
      this.thread.others,
      await atHead(this.folders, [path]),
    );
  }

  async diffs(paths: string[]): Promise<(FileDiff | {error: string})[]> {
    const head = await atHead(this.folders, paths);
    let others: OtherThread[] | undefined;
    const lazyOthers = () => (others ??= this.thread.others());

    // A few at a time: a file other threads edited too runs git on its own to count its lines.
    return mapLimit(paths, DIFF_CONCURRENCY, async path => {
      // A turn of the event loop per file: git has answered already, so nothing else would let the host, which
      // shares Electron's main process, answer anyone else during thousands of files.
      await nextTurn();

      return this.fileDiff(path, lazyOthers, head).catch(asError);
    });
  }

  /** The thread's files that other threads working in the same checkout changed too. */
  private sharedDetail(paths: string[]) {
    return sharedFiles(
      this.folders,
      paths,
      this.thread.events(),
      this.thread.others(),
    );
  }

  /** A file's diff against HEAD; when other threads changed it too, only this thread's part, if it can be told apart. */
  private async fileDiff(
    path: string,
    others: () => OtherThread[],
    head: AtHead,
  ): Promise<FileDiff> {
    const file = locateFile(this.folders, path);
    if (!file) throw new Error(`${path} is outside the project's folders.`);
    const modified = existsSync(file.absolute)
      ? readFileSync(file.absolute, 'utf8')
      : '';

    // "" when git doesn't know the file.
    const original = head.texts.get(file.absolute) ?? '';

    if (modified !== '') {
      const own = ownFileText(
        this.folders,
        file.absolute,
        original,
        this.thread.events(),
        others(),
      );

      if (own !== null && own !== modified) {
        return {
          original,
          modified: own,
          ...(await textNumstat(original, own)),
          othersExcluded: true,
        };
      }
    }

    return {
      original,
      modified,
      ...lineCounts(original, modified, head.counts.get(file.absolute)),
    };
  }
}

/** How many commits the log shows. */
const LOG_LIMIT = 50;

/** The branch checked out in `root`, against the default branch as the remote has it when it can, and its latest commits. */
async function branchLog(root: string): Promise<BranchLog> {
  const [branch, local] = await Promise.all([
    currentBranch(root),
    defaultBranch(root),
  ]);

  const remote = local && `origin/${local}`;
  const base =
    remote && (await localRepos.remoteBranchExists(root, remote))
      ? remote
      : local;

  // Labels only the branch and the base: `%D` would read every ref, and tools add thousands (1.5s on a large repo).
  // Before the first commit there's nothing to log.
  const [{ahead, behind}, tips, out] = await Promise.all([
    base ? localRepos.aheadBehind(root, base, 'HEAD') : {ahead: 0, behind: 0},
    git(root, ['rev-parse', 'HEAD', ...(base ? [base] : [])]).catch(() => ''),
    git(root, ['log', `-n${LOG_LIMIT}`, LOG_FORMAT]).catch(() => ''),
  ]);

  const [head, baseTip] = tips.split('\n');

  const commits = parseLog(out).map(c => {
    const refs = [
      c.hash === head && branch,
      c.hash === baseTip && base !== branch && base,
    ];

    return {...c, refs: refs.filter(r => typeof r === 'string')};
  });

  return {branch, base, ahead, behind, commits};
}

/** Commits on HEAD its upstream lacks, or, without one, that no remote branch has. */
async function unpushed(root: string): Promise<number> {
  try {
    const range = (await hasUpstream(root))
      ? ['@{u}..HEAD']
      : ['HEAD', '--not', '--remotes'];

    return (
      Number((await git(root, ['rev-list', '--count', ...range])).trim()) || 0
    );
  } catch {
    return 0; // No commits yet.
  }
}

async function gitState(folders: Folder[], paths: string[]): Promise<GitState> {
  const located = paths.map(path => ({path, file: locateFile(folders, path)}));
  const roots = [
    ...new Set(located.flatMap(l => (l.file ? [l.file.root] : []))),
  ];

  const repos = new Map<string, boolean>();
  // One `git status` per folder, not per file: a thread can touch hundreds of files.
  const dirty = new Map<string, Set<string> | null>();

  await Promise.all(
    roots.map(async root => {
      repos.set(root, await isRepo(root));
      if (repos.get(root)) dirty.set(root, await changedFiles(root));
    }),
  );

  const uncommittedPaths = located
    .filter(({file}) => {
      if (!file) return false;
      // Outside git there is no commit to compare with, so the change stays listed.
      if (!repos.get(file.root)) return true;
      const changed = dirty.get(file.root);
      // When status failed, keep the file listed rather than hide a change.
      if (!changed) return true;

      return changed.has(
        relative(file.root, file.absolute).split('\\').join('/'),
      );
    })
    .map(l => l.path);

  let uncommitted = 0;

  for (const p of uncommittedPaths) {
    const file = locateFile(folders, p);
    if (file && repos.get(file.root)) uncommitted++;
  }

  let ahead = 0;
  let canPush = false;
  let hasRemote = false;

  for (const f of folders) {
    if (!(await isRepo(f.path))) continue;
    const remote = Boolean(
      (await git(f.path, ['remote']).catch(() => '')).trim(),
    );

    hasRemote ||= remote;
    const n = await unpushed(f.path);
    if (n === 0) continue;
    ahead += n;
    if (remote) canPush = true;
  }

  return {uncommitted, uncommittedPaths, unpushed: ahead, canPush, hasRemote};
}

/**
 * Files with uncommitted changes under a folder, relative to it, untracked ones included; null when git fails. Renames
 * list both names.
 */
async function changedFiles(root: string): Promise<Set<string> | null> {
  try {
    const prefix = (await git(root, ['rev-parse', '--show-prefix'])).trim();
    // At the repository's top no pathspec is needed, and git uses its untracked cache only without one (see
    // Git.statusAll); below the top, status walks just that folder anyway.
    const out = await git(root, [
      ...(await localRepos.statusAll(root)),
      '--porcelain',
      '-z',
      ...(prefix ? ['--', '.'] : []),
    ]);

    const files = new Set<string>();

    for (const name of porcelainNames(out))
      if (name.startsWith(prefix)) files.add(name.slice(prefix.length));

    return files;
  } catch {
    return null;
  }
}

/** Files' text at HEAD and the lines changed since, by absolute path. */
interface AtHead {
  texts: Map<string, string>;
  counts: Map<string, LineCounts>;
}

/** Up to this many files, `git diff` names them; past it, it takes the whole folder, keeping the command line short. */
const NUMSTAT_NAMED = 100;

/**
 * The files' text at HEAD and their changed lines, with two git processes per folder: starting one blocks the host,
 * which shares Electron's main process, for a few milliseconds.
 */
async function atHead(folders: Folder[], paths: string[]): Promise<AtHead> {
  const files = paths.flatMap(path => locateFile(folders, path) ?? []);
  const roots = [...new Set(files.map(f => f.root))];
  const [texts, counts] = await Promise.all([
    headTexts(files),
    Promise.all(
      roots.map(root =>
        numstat(
          root,
          files
            .filter(f => f.root === root)
            .map(f => relative(root, f.absolute).split('\\').join('/')),
        ),
      ),
    ),
  ]);

  return {texts, counts: new Map(counts.flatMap(c => [...c]))};
}

/** Lines added and removed since HEAD in those of the files that changed, by absolute path; none outside git. */
async function numstat(
  root: string,
  rels: string[],
): Promise<Map<string, LineCounts>> {
  // Named when few: a reload of two files stays quick in a folder with thousands of other changes.
  const out = await git(root, [
    'diff',
    '--numstat',
    '--no-renames',
    '--relative',
    '-z',
    'HEAD',
    '--',
    ...(rels.length <= NUMSTAT_NAMED ? rels : ['.']),
  ]).catch(() => '');

  return new Map(
    [...parseNumstat(out)].map(([rel, counts]) => [join(root, rel), counts]),
  );
}
