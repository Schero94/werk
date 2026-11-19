import {posix} from 'node:path';

import type {
  AgentStaging,
  FileDiff,
  GitState,
} from '@n8n-loop/protocol/host-api/types';
import type {CloudSandbox} from '@n8n-loop/sandbox';

import {GitLocks} from '../git/git-locks';
import {porcelainNames, textNumstat} from '../git/thread-commit';

/** The host's git locks and the project whose cloud machine the box is on. */
export interface CloudLock {
  locks: Pick<GitLocks, 'run'>;
  projectId: string;
}

/**
 * The changes bar's git work for a cloud thread, run in its box. A cloud thread's changed files are taken as its own;
 * but the project's cloud threads share the machine's checkouts, so with a `lock`, commits, staging and pushes wait for
 * each other and for worktree operations on the same folders.
 */
export class CloudGit {
  constructor(
    private readonly box: CloudSandbox,
    private readonly lock?: CloudLock,
  ) {}

  /** Runs work holding the box's repository folders. */
  private held<T>(work: () => Promise<T>): Promise<T> {
    if (!this.lock) return work();
    const {locks, projectId} = this.lock;

    return locks.run(
      this.box.mounts.map(m => GitLocks.cloudRepo(projectId, m.path)),
      work,
    );
  }

  /** Where a path the agent wrote is: its repository's folder in the box and the path inside it. */
  private locate(path: string): {root: string; rel: string} | null {
    let abs: string;

    try {
      abs = posix.isAbsolute(path) ? path : this.box.resolve(path);
    } catch {
      return null;
    }

    const mount = this.box.mounts.find(
      m => abs === m.path || abs.startsWith(`${m.path}/`),
    );

    return mount
      ? {root: mount.path, rel: posix.relative(mount.path, abs)}
      : null;
  }

  /** The paths grouped by repository. */
  private byRoot(
    paths: readonly string[],
  ): Map<string, {path: string; rel: string}[]> {
    const groups = new Map<string, {path: string; rel: string}[]>();

    for (const path of paths) {
      const at = this.locate(path);
      if (!at) continue;
      const list = groups.get(at.root) ?? [];
      list.push({path, rel: at.rel});
      groups.set(at.root, list);
    }

    return groups;
  }

  private git(root: string, args: readonly string[]): Promise<string> {
    return this.box.git.git(root, args);
  }

  async state(paths: readonly string[]): Promise<GitState> {
    const uncommittedPaths: string[] = [];

    for (const [root, files] of this.byRoot(paths)) {
      // Raw: a trimmed status loses the first entry's leading space. -z, as on Local: names come unquoted, and a rename
      // lists both its names.
      const out = await this.box.git
        .gitRaw(root, [
          'status',
          '--porcelain',
          '-z',
          '--untracked-files=all',
          '--',
          ...files.map(f => f.rel),
        ])
        .catch(() => '');

      const changed = new Set(porcelainNames(out));

      for (const f of files)
        if (changed.has(f.rel)) uncommittedPaths.push(f.path);
    }

    let unpushed = 0;
    let hasRemote = false;

    for (const m of this.box.mounts) {
      const remote = await this.git(m.path, ['remote']).catch(() => '');
      if (remote.trim()) hasRemote = true;
      unpushed += await this.unpushed(m.path);
    }

    return {
      uncommitted: uncommittedPaths.length,
      uncommittedPaths,
      unpushed,
      canPush: unpushed > 0 && hasRemote,
      hasRemote,
    };
  }

  /** Commits on the thread's branch the remote doesn't have. */
  private async unpushed(root: string): Promise<number> {
    const range = (await this.git(root, ['rev-parse', '@{u}']).catch(() => ''))
      ? ['@{u}..HEAD']
      : ['HEAD', '--not', '--remotes'];

    return (
      Number(
        await this.git(root, ['rev-list', '--count', ...range]).catch(
          () => '0',
        ),
      ) || 0
    );
  }

  async commit(paths: readonly string[], message: string): Promise<GitState> {
    await this.held(() => this.commitHeld(paths, message));

    return this.state(paths);
  }

  private async commitHeld(
    paths: readonly string[],
    message: string,
  ): Promise<void> {
    let committed = false;

    for (const [root, files] of this.byRoot(paths)) {
      const rels = files.map(f => f.rel);
      await this.git(root, ['add', '-A', '--', ...rels]);
      const staged = await this.git(root, ['diff', '--cached', '--name-only']);
      if (!staged.trim()) continue;
      await this.git(root, ['commit', '-m', message, '--', ...rels]);
      committed = true;
    }

    if (!committed) throw new Error('There is nothing to commit.');
  }

  /** Stages the thread's files so the agent can write the commit itself. */
  stage(paths: readonly string[]): Promise<AgentStaging> {
    return this.held(() => this.stageHeld(paths));
  }

  private async stageHeld(paths: readonly string[]): Promise<AgentStaging> {
    const staged: string[] = [];

    for (const [root, files] of this.byRoot(paths)) {
      await this.git(root, ['add', '-A', '--', ...files.map(f => f.rel)]);
      const names = new Set(
        (await this.git(root, ['diff', '--cached', '--name-only', '-z'])).split(
          '\0',
        ),
      );

      for (const f of files) if (names.has(f.rel)) staged.push(f.path);
    }

    if (staged.length === 0) throw new Error('There is nothing to commit.');

    return {staged, otherStaged: []};
  }

  /** Pushes the thread's branch in every repository that has commits to push. */
  async push(paths: readonly string[]): Promise<GitState> {
    await this.held(async () => {
      for (const m of this.box.mounts) {
        if ((await this.unpushed(m.path)) === 0) continue;
        await this.git(m.path, ['push', '-u', 'origin', 'HEAD']);
      }
    });

    return this.state(paths);
  }

  async diff(path: string): Promise<FileDiff> {
    const at = this.locate(path);
    if (!at) throw new Error(`${path} is outside the thread's repositories.`);
    const abs = posix.join(at.root, at.rel);
    const modified = (await this.box.stat(abs))
      ? await this.box.readAbsolute(abs)
      : '';

    const original = await this.git(at.root, ['show', `HEAD:${at.rel}`]).catch(
      () => '',
    );

    return {original, modified, ...(await textNumstat(original, modified))};
  }
}
