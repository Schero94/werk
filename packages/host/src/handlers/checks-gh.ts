import {
  CheckRun,
  type PrComment,
  type PrThread,
  PullRequestInfo,
} from '@n8n-loop/protocol/host-api/checks';
import {z} from 'zod';

/** What went wrong running `gh`, from its exit code and stderr. */
export type GhFailure =
  | {kind: 'no-gh'}
  | {kind: 'no-auth'}
  | {kind: 'no-pr'}
  | {kind: 'no-checks'}
  | {kind: 'other'; message: string};

/** Sorts a failed `gh` call into a state the Checks tab knows how to show, from its own wording. */
export function classifyGhError(
  code: string | undefined,
  stderr: string,
): GhFailure {
  if (code === 'ENOENT') return {kind: 'no-gh'};
  if (/gh auth login/i.test(stderr)) return {kind: 'no-auth'};
  if (/no pull requests found/i.test(stderr)) return {kind: 'no-pr'};
  if (/no checks reported/i.test(stderr)) return {kind: 'no-checks'};

  return {kind: 'other', message: stderr.trim() || 'gh failed.'};
}

/** `gh pr view --json ...`'s stdout, as our `PullRequestInfo`. */
export function parsePrView(json: string): PullRequestInfo {
  return PullRequestInfo.parse(JSON.parse(json));
}

/** `gh pr checks --json ...`'s stdout, as our `CheckRun`s. */
export function parseChecks(json: string): CheckRun[] {
  return z.array(CheckRun).parse(JSON.parse(json));
}

/** A GraphQL comment node's shape, trimmed to what we read. */
interface CommentNode {
  databaseId: number;
  body: string;
  createdAt: string;
  url: string;
  author: {login: string; avatarUrl?: string | null} | null;
}

/** A `reviewThreads` GraphQL response's shape, trimmed to what we read. */
interface ThreadsResponse {
  data?: {
    repository?: {
      pullRequest?: {
        reviewThreads?: {
          nodes?: {
            id: string;
            isResolved: boolean;
            path: string | null;
            comments?: {nodes?: CommentNode[]};
          }[];
        };
        /** The pull request's top-level (issue) comments. */
        comments?: {nodes?: CommentNode[]};
      };
    };
  };
}

/** `gh api graphql`'s review-threads response, as our `PrThread`s. */
export function parseReviewThreads(json: string): PrThread[] {
  const nodes = (JSON.parse(json) as ThreadsResponse).data?.repository
    ?.pullRequest?.reviewThreads?.nodes;

  return nodes
    ? nodes.map(n => ({
        id: n.id,
        resolved: n.isResolved,
        path: n.path,
        comments: (n.comments?.nodes ?? []).map(c => ({
          id: c.databaseId,
          author: c.author?.login ?? null,
          authorAvatarUrl: c.author?.avatarUrl ?? null,
          body: c.body,
          createdAt: c.createdAt,
          url: c.url,
        })),
      }))
    : [];
}

/** `gh api graphql`'s top-level `comments` field, as our `PrComment`s. */
export function parsePrComments(json: string): PrComment[] {
  const nodes = (JSON.parse(json) as ThreadsResponse).data?.repository
    ?.pullRequest?.comments?.nodes;

  return (nodes ?? []).map(c => ({
    id: c.databaseId,
    author: c.author?.login ?? null,
    authorAvatarUrl: c.author?.avatarUrl ?? null,
    body: c.body,
    createdAt: c.createdAt,
    url: c.url,
  }));
}

/** Arguments for `gh pr comment`, posting a top-level comment on the pull request at this URL. */
export function postCommentArgs(prUrl: string, body: string): string[] {
  return ['pr', 'comment', prUrl, '--body', body];
}

/** Arguments for `gh api -X PATCH`, editing one of the viewer's own review comments by its REST id. */
export function editCommentArgs(
  repo: string,
  commentId: number,
  body: string,
): string[] {
  return [
    'api',
    '-X',
    'PATCH',
    `repos/${repo}/pulls/comments/${commentId}`,
    '-f',
    `body=${body}`,
  ];
}

/** Arguments for `gh api -X DELETE`, deleting one of the viewer's own review comments by its REST id. */
export function deleteCommentArgs(repo: string, commentId: number): string[] {
  return ['api', '-X', 'DELETE', `repos/${repo}/pulls/comments/${commentId}`];
}
