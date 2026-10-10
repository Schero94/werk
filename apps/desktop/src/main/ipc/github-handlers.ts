import type { AppContext } from "../app-context";
import {
  addComment,
  markViewed,
  pullDetail,
  pullFileDiff,
  pullList,
  replyToThread,
  reposIn,
  resolveThread,
  submitReview,
} from "../github";
import type { Handlers } from "./register";

type GithubHandlers = Pick<
  Handlers,
  | "githubPulls"
  | "githubPull"
  | "githubFileDiff"
  | "githubReview"
  | "githubComment"
  | "githubReply"
  | "githubResolve"
  | "githubViewed"
>;

/** Pull requests in the GitHub repositories behind a project's folders, read and reviewed through the GitHub CLI. */
export function githubHandlers(ctx: AppContext): GithubHandlers {
  return {
    async githubPulls(projectId) {
      const project = ctx.store.project(projectId);
      if (!project) throw new Error("That project no longer exists.");
      const folders = project.artifacts.flatMap((a) => (a.kind === "folder" ? [a.path] : []));
      return pullList(await reposIn(folders));
    },
    githubPull: (repo, number) => pullDetail(repo, number),
    async githubFileDiff(repo, file) {
      return { ...(await pullFileDiff(repo, file)), additions: 0, deletions: 0 };
    },
    githubReview: (repo, number, review) => submitReview(repo, number, review),
    githubComment: (repo, number, body) => addComment(repo, number, body),
    githubReply: (repo, number, commentId, body) => replyToThread(repo, number, commentId, body),
    githubResolve: (threadId, resolved) => resolveThread(threadId, resolved),
    githubViewed: (pullId, path, viewed) => markViewed(pullId, path, viewed),
  };
}
