import type {SharedChoice} from '@n8n-loop/protocol/host-api/inputs';
import type {
  AgentStaging,
  BranchLog,
  BranchPr,
  FileDiff,
  GitState,
  SharedFile,
} from '@n8n-loop/protocol/host-api/types';

/**
 * The changes bar's git work for one thread, wherever the thread runs: in a checkout on this computer that other
 * threads may share ({@link LocalThreadGit}), or alone in its cloud box ({@link CloudThreadGit}). Paths are as the
 * agent wrote them.
 */
export interface ThreadGit {
  /** Whether the files are committed and pushed. */
  state(paths: string[]): Promise<GitState>;
  /** Commits the files, those other threads changed too as `choice` says; throws when there's nothing to commit. */
  commit(
    paths: string[],
    message: string,
    choice: SharedChoice,
  ): Promise<GitState>;
  /** The files other threads in the same checkout changed too. */
  shared(paths: string[]): Promise<SharedFile[]>;
  /** Stages what a commit of the files would take, for the agent to commit; see the stageForAgent handler. */
  stage(
    paths: string[],
    choice: SharedChoice,
    others: 'include' | 'unstage' | undefined,
  ): Promise<AgentStaging>;
  /** Pushes every repository with commits to push. */
  push(paths: string[]): Promise<GitState>;
  /** Puts the files back as HEAD has them; returns those it left alone. */
  discard(paths: string[]): Promise<string[]>;
  /** The branch of the thread's first repository and its latest commits; null when there's none to show. */
  branchLog(): Promise<BranchLog | null>;
  /** The pull request opened from that branch; null when there's none or it can't be told. */
  branchPr(): Promise<BranchPr | null>;
  /** A file against HEAD. */
  diff(path: string): Promise<FileDiff>;
  /** {@link diff} for many files, in order; a file that fails gets its error instead. */
  diffs(paths: string[]): Promise<(FileDiff | {error: string})[]>;
}

/** How many files' diffs are worked out at once. */
export const DIFF_CONCURRENCY = 8;

export function asError(err: unknown): {error: string} {
  return {error: err instanceof Error ? err.message : String(err)};
}
