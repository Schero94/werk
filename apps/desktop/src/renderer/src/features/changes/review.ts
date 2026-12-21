import type {ReviewAsk} from '@n8n-werk/protocol/host-api/review';
import type {ChangeStage, DiffScope} from '@n8n-werk/protocol/host-api/types';

import {formatReviewMessage} from '../../lib/review-message';

/** A comment on lines of a file, waiting to be sent to the agent with the rest of the review. */
export interface ReviewComment {
  id: string;
  path: string;
  /** Reopen the comparison this comment came from, even after its tab closes. */
  stage?: ChangeStage;
  base?: string;
  /** "new" for lines of the file as it is now, "old" for lines the change removed. */
  side: 'new' | 'old';
  /** 1-based lines on that side. */
  startLine: number;
  endLine: number;
  /** The line of the file as it is now that the comment shows under. */
  anchor: number;
  /** The commented lines, so the agent sees what was meant even after the file moves on. */
  code: string;
  text: string;
  /** When it was made, for its place among the thread's quotes in the tray; comments saved before have none. */
  at?: number;
}

/** Where a new comment goes and what it says; the review gives it its id, time and comparison. */
export type NewComment = Omit<ReviewComment, 'id' | 'at'>;

/**
 * A comment made now, in the comparison on screen: in the branch view it's on the branch, so it can go to the PR.
 * Every way of making a comment goes through here, so none comes out looking like an uncommitted one.
 */
export function newComment(
  comment: NewComment,
  scope: DiffScope | undefined,
): ReviewComment {
  return {
    ...comment,
    ...(scope &&
      !comment.stage && {stage: 'branch' as const, base: scope.base}),
    id: crypto.randomUUID(),
    at: Date.now(),
  };
}

export function lineLabel(c: {
  side: 'new' | 'old';
  startLine: number;
  endLine: number;
}): string {
  const lines =
    c.startLine === c.endLine
      ? `line ${c.startLine}`
      : `lines ${c.startLine}–${c.endLine}`;

  return c.side === 'old'
    ? `Removed ${lines}`
    : lines[0]!.toUpperCase() + lines.slice(1);
}

export function formatReview(
  comments: ReviewComment[],
  summary: string,
): string {
  return formatReviewMessage({
    summary,
    comments: comments.map(c => ({
      path: c.path,
      lines: lineLabel(c).toLowerCase(),
      startLine: c.startLine,
      code: c.code,
      text: c.text,
    })),
  });
}

/** A question's whole thread as a review comment's text, for the agent to act on. */
export function askAsComment(ask: ReviewAsk): string {
  const turns = [ask, ...(ask.replies ?? [])];
  const log = turns
    .map(t => `Q: ${t.question}\nA: ${t.answer ?? '(no answer)'}`)
    .join('\n\n');

  return `${turns.at(-1)!.question}\n\n(What I asked while reviewing, and the answers I got:\n${log})`;
}

/** A question on lines of a file, made into a comment on those lines. */
export function askToComment(ask: ReviewAsk, path: string): NewComment {
  return {
    path,
    side: ask.side ?? 'new',
    startLine: ask.startLine ?? 1,
    endLine: ask.endLine ?? 1,
    anchor: ask.anchor ?? ask.endLine ?? 1,
    code: ask.code ?? '',
    text: askAsComment(ask),
  };
}

/** Why the review can't be posted to the PR from here, or null when it can. */
export function githubBlocked(
  prNumber: number,
  branchView: boolean,
  reviewedHead: string | null | undefined,
  comments: ReviewComment[],
): string | null {
  if (!branchView) {
    return `Uncommitted changes aren't in the PR. Switch to PR #${prNumber} to post a review there.`;
  }

  const local = comments.filter(c => c.stage !== 'branch').length;

  if (local > 0) {
    return local === 1
      ? "1 comment is on uncommitted changes, which aren't in the PR. Remove it or send it to the agent."
      : `${local} comments are on uncommitted changes, which aren't in the PR. Remove them or send them to the agent.`;
  }

  return reviewedHead
    ? null
    : "Couldn't read which commit the branch is at, so there's nothing to post the review against.";
}
