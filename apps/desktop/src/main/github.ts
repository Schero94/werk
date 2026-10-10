import { spawn } from "node:child_process";
import type { PullFileRef, PullReviewInput } from "../shared/inputs";
import type {
  GithubUser,
  PullDetail,
  PullEvent,
  PullFile,
  PullList,
  PullRole,
  PullState,
  PullSummary,
  PullThread,
} from "../shared/types";
import { git } from "./git";

/**
 * GitHub through the GitHub CLI, so the user's existing `gh auth login` is all the sign-in there is and no token passes
 * through the app.
 */

const NOT_INSTALLED =
  "The GitHub CLI isn't installed. Install it (brew install gh, or https://cli.github.com) and run `gh auth login`.";
const NOT_SIGNED_IN = "The GitHub CLI isn't signed in. Run `gh auth login` in a terminal, then refresh.";

/** Runs gh, with `input` on stdin, and gives back what it printed; failures carry gh's own message. */
export function gh(args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("gh", args, { env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    child.on("error", (e: NodeJS.ErrnoException) => reject(new Error(e.code === "ENOENT" ? NOT_INSTALLED : e.message)));
    child.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8");
      if (code === 0) return resolve(stdout);
      const stderr = Buffer.concat(err).toString("utf8").trim();
      if (/gh auth login|not logged in|authentication/i.test(stderr)) return reject(new Error(NOT_SIGNED_IN));
      reject(new Error(githubMessage(stdout) ?? (stderr || `gh ${args[0]} failed (exit ${code}).`)));
    });
    child.stdin.end(input ?? "");
  });
}

/** The message in a GitHub API error body, with any field errors, which say more than gh's own summary. */
function githubMessage(stdout: string): string | null {
  try {
    const body = JSON.parse(stdout) as { message?: string; errors?: (string | { message?: string })[] };
    if (!body.message && !body.errors) return null;
    const details = (body.errors ?? []).map((e) => (typeof e === "string" ? e : e.message)).filter(Boolean);
    return [body.message, ...details].filter(Boolean).join(": ");
  } catch {
    return null;
  }
}

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const out = await gh(["api", "graphql", "--input", "-"], JSON.stringify({ query, variables }));
  const res = JSON.parse(out) as { data?: T; errors?: { message: string }[] };
  if (res.errors?.length) throw new Error(res.errors.map((e) => e.message).join("\n"));
  return res.data as T;
}

async function rest<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const args = ["api", "--method", method, path];
  if (body !== undefined) args.push("--input", "-");
  const out = await gh(args, body === undefined ? undefined : JSON.stringify(body));
  return (out.trim() ? JSON.parse(out) : null) as T;
}

/** `owner/name` from a GitHub remote URL in any of its forms, or null for anything else. */
export function repoFromRemote(url: string): string | null {
  const m = /^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The GitHub repositories the folders' remotes point at, origin's first. */
export async function reposIn(folders: string[]): Promise<string[]> {
  const repos = new Set<string>();
  for (const folder of folders) {
    const out = await git(folder, ["remote", "-v"]).catch(() => "");
    const lines = out.split("\n").sort((a, b) => Number(b.startsWith("origin")) - Number(a.startsWith("origin")));
    for (const line of lines) {
      const repo = repoFromRemote(line.split(/\s+/)[1] ?? "");
      if (repo) repos.add(repo);
    }
  }
  return [...repos];
}

interface RawUser {
  login: string;
  avatarUrl: string;
}
const user = (u: RawUser | null | undefined): GithubUser => u ?? { login: "ghost", avatarUrl: "" };

const SUMMARY_FIELDS = `number title url isDraft state createdAt updatedAt headRefName baseRefName additions deletions reviewDecision
  author { login avatarUrl } repository { nameWithOwner }`;

interface RawSummary {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  state: "OPEN" | "CLOSED" | "MERGED";
  createdAt: string;
  updatedAt: string;
  headRefName: string;
  baseRefName: string;
  additions: number;
  deletions: number;
  reviewDecision: PullSummary["reviewDecision"];
  author: RawUser | null;
  repository: { nameWithOwner: string };
}

const toSummary = (p: RawSummary, roles: PullRole[]): PullSummary => ({
  repo: p.repository.nameWithOwner,
  number: p.number,
  title: p.title,
  url: p.url,
  author: user(p.author),
  state: p.state.toLowerCase() as PullState,
  draft: p.isDraft,
  createdAt: Date.parse(p.createdAt),
  updatedAt: Date.parse(p.updatedAt),
  headRef: p.headRefName,
  baseRef: p.baseRefName,
  additions: p.additions,
  deletions: p.deletions,
  reviewDecision: p.reviewDecision ?? null,
  roles,
});

const ROLE_QUERIES: [PullRole, string][] = [
  ["author", "author:@me"],
  ["assignee", "assignee:@me"],
  ["reviewer", "review-requested:@me"],
];

/** Open pull requests in the repositories that the user opened, is assigned, or is asked to review. */
export async function listPulls(repos: string[]): Promise<PullSummary[]> {
  if (repos.length === 0) return [];
  const scope = repos.map((r) => `repo:${r}`).join(" ");
  const results = await Promise.all(
    ROLE_QUERIES.map(async ([role, qualifier]) => {
      const data = await graphql<{ search: { nodes: (RawSummary | Record<string, never>)[] } }>(
        `query($q: String!) { search(query: $q, type: ISSUE, first: 100) { nodes { ... on PullRequest { ${SUMMARY_FIELDS} } } } }`,
        { q: `${scope} is:pr is:open archived:false ${qualifier} sort:updated-desc` },
      );
      return { role, pulls: data.search.nodes.filter((n): n is RawSummary => "number" in n) };
    }),
  );
  const byKey = new Map<string, PullSummary>();
  for (const { role, pulls } of results) {
    for (const p of pulls) {
      const key = `${p.repository.nameWithOwner}#${p.number}`;
      const known = byKey.get(key);
      if (known) known.roles.push(role);
      else byKey.set(key, toSummary(p, [role]));
    }
  }
  return [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function pullList(repos: string[]): Promise<PullList> {
  if (repos.length === 0) return { repos, pulls: [], error: null };
  try {
    return { repos, pulls: await listPulls(repos), error: null };
  } catch (err) {
    return { repos, pulls: [], error: err instanceof Error ? err.message : String(err) };
  }
}

const split = (repo: string) => {
  const [owner, name] = repo.split("/") as [string, string];
  return { owner, name };
};

const DETAIL_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id body headRefOid baseRefOid mergeable ${SUMMARY_FIELDS}
      assignees(first: 20) { nodes { login } }
      reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login avatarUrl } } } }
      latestReviews(first: 20) { nodes { state author { login avatarUrl } } }
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      files(first: 100) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } }
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path diffSide line startLine originalLine originalStartLine
          comments(first: 100) { nodes { databaseId body createdAt author { login avatarUrl } } }
        }
      }
      comments(first: 100) { nodes { body createdAt author { login avatarUrl } } }
      reviews(first: 100) { nodes { body state submittedAt author { login avatarUrl } } }
    }
  }
}`;

const FILES_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } }
    }
  }
}`;

interface FilesPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: { path: string; viewerViewedState: "VIEWED" | "UNVIEWED" | "DISMISSED" }[];
}

interface RawDetail extends RawSummary {
  id: string;
  body: string;
  headRefOid: string;
  baseRefOid: string;
  mergeable: PullDetail["mergeable"];
  assignees: { nodes: { login: string }[] };
  reviewRequests: { nodes: { requestedReviewer: RawUser | Record<string, never> | null }[] };
  latestReviews: { nodes: { state: string; author: RawUser | null }[] };
  commits: { nodes: { commit: { statusCheckRollup: { state: PullDetail["checks"] } | null } }[] };
  files: FilesPage;
  reviewThreads: {
    nodes: {
      id: string;
      isResolved: boolean;
      isOutdated: boolean;
      path: string;
      diffSide: "LEFT" | "RIGHT";
      line: number | null;
      startLine: number | null;
      originalLine: number | null;
      originalStartLine: number | null;
      comments: { nodes: { databaseId: number; body: string; createdAt: string; author: RawUser | null }[] };
    }[];
  };
  comments: { nodes: { body: string; createdAt: string; author: RawUser | null }[] };
  reviews: { nodes: { body: string; state: string; submittedAt: string | null; author: RawUser | null }[] };
}

interface RestFile {
  filename: string;
  previous_filename?: string;
  status: PullFile["status"];
  additions: number;
  deletions: number;
  patch?: string;
}

export async function pullDetail(repo: string, number: number): Promise<PullDetail> {
  const { owner, name } = split(repo);
  const data = await graphql<{ viewer: { login: string }; repository: { pullRequest: RawDetail | null } | null }>(
    DETAIL_QUERY,
    { owner, name, number },
  );
  const p = data.repository?.pullRequest;
  if (!p) throw new Error(`${repo}#${number} wasn't found.`);

  // The REST list has renames and which files have no text diff; GraphQL has what the user marked viewed.
  const [restFiles, viewedStates, mergeBase] = await Promise.all([
    restFilesOf(repo, number),
    allViewedStates(owner, name, number, p.files),
    rest<{ merge_base_commit: { sha: string } }>("GET", `repos/${repo}/compare/${p.baseRefOid}...${p.headRefOid}`)
      .then((c) => c.merge_base_commit.sha)
      .catch(() => p.baseRefOid),
  ]);

  const viewer = data.viewer.login;
  const roles: PullRole[] = [];
  if (p.author?.login === viewer) roles.push("author");
  if (p.assignees.nodes.some((a) => a.login === viewer)) roles.push("assignee");
  const requested = p.reviewRequests.nodes.flatMap((r) =>
    r.requestedReviewer && "login" in r.requestedReviewer ? [r.requestedReviewer as RawUser] : [],
  );
  if (requested.some((r) => r.login === viewer)) roles.push("reviewer");

  // Everyone asked to review or who has, with where they stand.
  const reviewers = new Map<string, PullDetail["reviewers"][number]>();
  for (const r of requested) reviewers.set(r.login, { user: user(r), state: null });
  for (const r of p.latestReviews.nodes) {
    const u = user(r.author);
    if (!reviewers.has(u.login)) reviewers.set(u.login, { user: u, state: r.state });
  }

  const threads: PullThread[] = p.reviewThreads.nodes.map((t) => {
    const outdated = t.isOutdated || t.line === null;
    return {
      id: t.id,
      path: t.path,
      side: t.diffSide === "LEFT" ? "old" : "new",
      line: outdated ? null : t.line,
      startLine: outdated ? null : t.startLine,
      resolved: t.isResolved,
      outdated,
      comments: t.comments.nodes.map((c) => ({
        id: c.databaseId,
        author: user(c.author),
        body: c.body,
        createdAt: Date.parse(c.createdAt),
      })),
    };
  });

  const events: PullEvent[] = [
    ...p.comments.nodes.map(
      (c): PullEvent => ({ kind: "comment", author: user(c.author), body: c.body, createdAt: Date.parse(c.createdAt) }),
    ),
    // A review with only line comments and no summary is shown by its threads, unless it decided something.
    ...p.reviews.nodes
      .filter((r) => r.submittedAt && (r.body.trim() || r.state === "APPROVED" || r.state === "CHANGES_REQUESTED"))
      .map(
        (r): PullEvent => ({
          kind: "review",
          author: user(r.author),
          body: r.body,
          createdAt: Date.parse(r.submittedAt!),
          state: r.state,
        }),
      ),
  ].sort((a, b) => a.createdAt - b.createdAt);

  return {
    ...toSummary(p, roles),
    nodeId: p.id,
    body: p.body,
    headSha: p.headRefOid,
    mergeBaseSha: mergeBase,
    viewer,
    mergeable: p.mergeable,
    checks: p.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
    reviewers: [...reviewers.values()],
    files: restFiles.map((f) => ({
      path: f.filename,
      previousPath: f.previous_filename ?? null,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      binary: f.patch === undefined && f.additions + f.deletions > 0,
      viewed: viewedStates.get(f.filename) === "VIEWED",
    })),
    threads,
    events,
  };
}

/** Every changed file, a page of 100 at a time; GitHub lists at most 3000. */
async function restFilesOf(repo: string, number: number): Promise<RestFile[]> {
  const files: RestFile[] = [];
  for (let page = 1; page <= 30; page++) {
    const batch = await rest<RestFile[]>("GET", `repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
  return files;
}

async function allViewedStates(owner: string, name: string, number: number, first: FilesPage) {
  const states = new Map<string, string>();
  let page: FilesPage | undefined = first;
  for (let i = 0; page && i < 30; i++) {
    for (const f of page.nodes) states.set(f.path, f.viewerViewedState);
    if (!page.pageInfo.hasNextPage) break;
    const data: { repository: { pullRequest: { files: FilesPage } } } = await graphql(FILES_QUERY, {
      owner,
      name,
      number,
      after: page.pageInfo.endCursor,
    });
    page = data.repository.pullRequest.files;
  }
  return states;
}

/** A file's text at a commit, or "" when it isn't there. */
async function fileAt(repo: string, path: string, sha: string): Promise<string> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  try {
    return await gh([
      "api",
      "-H",
      "Accept: application/vnd.github.raw+json",
      `repos/${repo}/contents/${encoded}?ref=${sha}`,
    ]);
  } catch (err) {
    if (err instanceof Error && /not found/i.test(err.message)) return "";
    throw err;
  }
}

/** The two sides of a changed file: at the merge base (under its old name, for a rename) and at the head. */
export async function pullFileDiff(repo: string, file: PullFileRef): Promise<{ original: string; modified: string }> {
  const [original, modified] = await Promise.all([
    file.status === "added" ? "" : fileAt(repo, file.previousPath ?? file.path, file.baseSha),
    file.status === "removed" ? "" : fileAt(repo, file.path, file.headSha),
  ]);
  return { original, modified };
}

export async function submitReview(repo: string, number: number, review: PullReviewInput): Promise<void> {
  await rest("POST", `repos/${repo}/pulls/${number}/reviews`, {
    commit_id: review.commitId,
    event: review.event,
    ...(review.body ? { body: review.body } : {}),
    comments: review.comments.map((c) => {
      const side = c.side === "old" ? "LEFT" : "RIGHT";
      return {
        path: c.path,
        body: c.body,
        line: c.endLine,
        side,
        ...(c.startLine < c.endLine ? { start_line: c.startLine, start_side: side } : {}),
      };
    }),
  });
}

export async function addComment(repo: string, number: number, body: string): Promise<void> {
  await rest("POST", `repos/${repo}/issues/${number}/comments`, { body });
}

export async function replyToThread(repo: string, number: number, commentId: number, body: string): Promise<void> {
  await rest("POST", `repos/${repo}/pulls/${number}/comments/${commentId}/replies`, { body });
}

export async function resolveThread(threadId: string, resolved: boolean): Promise<void> {
  const mutation = resolved ? "resolveReviewThread" : "unresolveReviewThread";
  await graphql(`mutation($id: ID!) { ${mutation}(input: { threadId: $id }) { thread { id } } }`, { id: threadId });
}

export async function markViewed(pullId: string, path: string, viewed: boolean): Promise<void> {
  const mutation = viewed ? "markFileAsViewed" : "unmarkFileAsViewed";
  await graphql(
    `mutation($id: ID!, $path: String!) { ${mutation}(input: { pullRequestId: $id, path: $path }) { clientMutationId } }`,
    { id: pullId, path },
  );
}
