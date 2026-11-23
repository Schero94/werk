import type {
  AgentStaging,
  FileDiff,
  GitState,
  SharedFile,
} from '@n8n-loop/protocol/host-api/types';
import type {CloudSandbox} from '@n8n-loop/sandbox';

import {CloudGit, type CloudLock} from '../../cloud/cloud-git';
import {mapLimit} from '../../map-limit';
import {asError, DIFF_CONCURRENCY, type ThreadGit} from './thread-git';

/**
 * A cloud thread's git, run in its box by {@link CloudGit}. Its changed files are taken as its own, so committing
 * ignores the shared-file choice; the lock keeps commits on the machine's shared checkouts from racing.
 */
export class CloudThreadGit implements ThreadGit {
  private readonly git: CloudGit;

  constructor(box: CloudSandbox, lock?: CloudLock) {
    this.git = new CloudGit(box, lock);
  }

  state(paths: string[]): Promise<GitState> {
    return this.git.state(paths);
  }

  commit(paths: string[], message: string): Promise<GitState> {
    return this.git.commit(paths, message);
  }

  async shared(): Promise<SharedFile[]> {
    return [];
  }

  stage(paths: string[]): Promise<AgentStaging> {
    return this.git.stage(paths);
  }

  push(paths: string[]): Promise<GitState> {
    return this.git.push(paths);
  }

  async discard(): Promise<string[]> {
    throw new Error("Discarding changes isn't available in the cloud yet.");
  }

  async branchLog(): Promise<null> {
    return null;
  }

  async branchPr(): Promise<null> {
    return null;
  }

  diff(path: string): Promise<FileDiff> {
    return this.git.diff(path);
  }

  /** A few at a time: each runs git in the cloud box, and a thread can touch hundreds of files. */
  diffs(paths: string[]): Promise<(FileDiff | {error: string})[]> {
    return mapLimit(paths, DIFF_CONCURRENCY, path =>
      this.git.diff(path).catch(asError),
    );
  }
}
