import type {
  AdapterId,
  Attachment,
  CoreEvent,
  MessageIntent,
  ModelReasoning,
  SettingsView,
  StepUsage,
} from "@rokura/protocol";

export type { CredentialSummary, ModelKeySource, ModelReasoning, ModelSummary } from "@rokura/protocol";

/** A provider Rokura can connect to, for creating credentials. */
export interface ProviderSummary {
  id: string;
  name: string;
  adapter: AdapterId;
  baseURL?: string;
  envKey?: string;
}

export type AppSettings = SettingsView;

/** A model in the catalog that can be enabled. */
export interface CatalogModelSummary {
  id: string;
  name: string;
  contextWindow: number;
  reasoning: ModelReasoning | null;
  /** USD per million tokens. */
  cost?: { input: number; output: number };
  releaseDate: string;
}

export interface CatalogProviderSummary {
  id: string;
  name: string;
  models: CatalogModelSummary[];
}

interface ArtifactBase {
  id: string;
  /** Unique within the project; how the agent refers to it, e.g. "api" in "api/src/index.ts". */
  name: string;
  /** Why the agent can't use it right now, e.g. a folder that was moved. */
  problem: string | null;
}

/** A local folder the agent can read and change. */
export interface FolderArtifact extends ArtifactBase {
  kind: "folder";
  path: string;
}

/** Something a project gives the agent to work with. Each kind decides how it reaches the agent. */
export type Artifact = FolderArtifact;
export type ArtifactKind = Artifact["kind"];

export const PROJECT_COLORS = [
  "gray",
  "blue",
  "purple",
  "pink",
  "blush",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "white",
] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

/** An uploaded project icon is kept inline in workspace.json, so it stays small: about 150 KB once decoded. */
export const MAX_PROJECT_IMAGE_CHARS = 200_000;

/** How a project is shown in the sidebar and title bar. */
export interface ProjectIcon {
  /** An id from the renderer's icon set, or an emoji. */
  glyph: string;
  color: ProjectColor;
  /** An uploaded image as a data URL (PNG, JPEG, WebP, GIF or SVG); shown instead of the glyph when set. */
  image?: string;
  /** Draws the icon on a rounded tile filled with its color, like an app icon. */
  background?: boolean;
}

/** One git repository's checkout inside a worktree. */
export interface WorktreeRepo {
  /** The repository's main checkout. */
  repoRoot: string;
  /** Where this repository's worktree lives on disk. */
  path: string;
  /** The branch checked out in the worktree. */
  branch: string;
  /** The branch the worktree is kept up to date with and lands into, or null when it has none (e.g. it is the default branch). */
  baseBranch: string | null;
  /** The branch the main checkout was switched to when this worktree was converted from it; null otherwise. */
  returnBranch: string | null;
}

/** A second checkout of the project's git folders, where threads can work without touching the current branch. */
export interface Worktree {
  id: string;
  /** `converted` when it was the project's current branch, `created` when it was made fresh. */
  origin: "created" | "converted";
  createdAt: number;
  /** One per git repository among the project's folders; folders outside git are shared with the current branch. */
  repos: WorktreeRepo[];
  /** Why threads can't run in it right now, e.g. its folder was deleted. */
  problem: string | null;
}

export interface Project {
  id: string;
  name: string;
  /** In order; the first folder is where shell commands run by default. */
  artifacts: Artifact[];
  /** Absent until the user picks one; the default stack icon is shown instead. */
  icon?: ProjectIcon;
  worktrees: Worktree[];
  createdAt: number;
  /** Before committing, show which files other threads changed too and ask what to do with them. Off when absent. */
  warnSharedCommits?: boolean;
}

export type ThreadStatus = "idle" | "running" | "waiting";

export interface ThreadSummary {
  id: string;
  projectId: string;
  /** The worktree the thread works in, or null for the project's current branch. */
  worktreeId: string | null;
  /** The branch the thread works on, once recorded. A thread whose branch isn't checked out anywhere waits for it. */
  branch: string | null;
  title: string;
  createdAt: number;
  updatedAt: number;
  status: ThreadStatus;
  /** When the thread was archived, or null; archived threads are hidden from the sidebar. */
  archivedAt: number | null;
  /** A turn finished while the user wasn't looking at the thread, and they haven't opened it since. */
  unread: boolean;
}

export interface Workspace {
  projects: Project[];
  threads: ThreadSummary[];
  activeProjectId: string | null;
  /** Null while a project is selected but its next thread hasn't started yet. */
  activeThreadId: string | null;
  /** Where the blank thread will work: a worktree, or null for the current branch. Meaningless once a thread is open. */
  activeWorktreeId: string | null;
}

/** How a worktree or the current branch stands: its changes, and how far it is from its base branch. */
export interface BranchStatus {
  /** Files with uncommitted changes, across the repositories. */
  dirty: number;
  /** Commits the branch has that its base lacks. */
  ahead: number;
  /** Commits its base has that the branch lacks. */
  behind: number;
  /** The worktree's folder is gone from disk. */
  missing: boolean;
  /** Files git left with conflicts, across the repositories. */
  conflicts: number;
  /** A merge or rebase is in progress, waiting to be finished or aborted, conflicts resolved or not. */
  unfinished: boolean;
}

/** Whose side, from the user's point of view: their branch is "mine", what is coming in is "theirs". */
export type ConflictSide = "mine" | "theirs";

/** A file git left with conflicts. */
export interface ConflictFile {
  /** Relative to its checkout. */
  path: string;
  /** The file as it is on disk, markers included; null when it's gone, binary or too large to edit here. */
  text: string | null;
  /** Which side deleted the file, when one did; the other side changed it. */
  deletedBy: ConflictSide | "both" | null;
}

/** A checkout (main or worktree folder) that has conflicts, or a merge or rebase waiting to be finished. */
export interface ConflictCheckout {
  /** The checkout's folder; what a resolution addresses it by. */
  path: string;
  /** The repository's folder name, to tell checkouts apart in a multi-folder project. */
  name: string;
  /** What is in progress; null when files conflict with nothing to finish, e.g. after a stash was put back. */
  operation: "merge" | "rebase" | null;
  files: ConflictFile[];
}

export interface ConflictState {
  checkouts: ConflictCheckout[];
}

export interface WorktreeStatus {
  /** False when none of the project's folders is a git repository, so worktrees aren't offered. */
  git: boolean;
  /** The branch checked out in the project's folders now; null when detached. */
  branch: string | null;
  /** The repository's default branch (main or master), if it can be found. */
  defaultBranch: string | null;
  current: BranchStatus;
  /** By worktree id. */
  worktrees: Record<string, BranchStatus>;
  /** The worktree whose latest commit the project folder is showing, and how many commits it has made since; null
   * while the folder is on a branch of its own. */
  showing: { worktreeId: string; newCommits: number } | null;
}

/**
 * What the project folder shows: a branch checked out the usual way, or a worktree's branch at its latest commit. The
 * worktree keeps its branch; the folder only shows the commit, detached, so nothing moves between folders.
 */
export type FolderTarget = { kind: "branch"; branch: string } | { kind: "worktree"; worktreeId: string };

/** A branch a new worktree can start from, or be opened on. */
export interface BranchChoice {
  /** As git names it: `feat/x`, or `origin/feat/x` for a remote branch. */
  name: string;
  kind: "local" | "remote";
  /** When it was last committed to, in ms. */
  committedAt: number;
  /** Why a worktree can't be opened on it, e.g. it is checked out in the project folder; null when it can. */
  taken: string | null;
  isDefault: boolean;
}

/** A branch the project folder can be set to: one no worktree has checked out. */
export interface FolderBranch {
  name: string;
  isDefault: boolean;
}

/** What a merge needs before it can go ahead; the user agrees by running it again with these turned on. */
export interface MergeBlocked {
  /** The worktree has uncommitted changes, which would be committed first. */
  commit: boolean;
  /** The main checkout is on another branch; this is the default branch it would be switched to. */
  switchTo: string | null;
  /** The default branch has uncommitted changes in the worktree holding it; this is that branch. They would be set
   * aside for the merge and put back on it afterwards. */
  setAside: string | null;
}

export interface WorktreeResult {
  message: string;
  /** Set when nothing was done because the merge needs a go-ahead for something; see `MergeBlocked`. */
  blocked: MergeBlocked | null;
  /** Things that went through but need a look, e.g. a stash that didn't apply cleanly and was kept. */
  warnings: string[];
  /** Files that conflict while updating; the worktree is left mid-merge for the agent or the user to resolve. */
  conflicts: string[];
  /** The worktree that was created or converted to, if any. */
  worktreeId: string | null;
  /** After the project folder changed, what it showed before, to switch back to. */
  switchBack: FolderTarget | null;
}

/** A message in the conversation as the model receives it. Content is a string or a list of typed parts. */
export interface ContextMessage {
  role: "user" | "assistant" | "tool" | "system";
  content: string | { type: string; [key: string]: unknown }[];
  /** Carries the `STEERED` mark on messages the user steered a running turn with. */
  providerOptions?: Record<string, unknown>;
}

/** Everything the model was sent for a thread: the preamble every request starts with, then the conversation. */
/** A file as it was before the thread and as it is now, for the code review. */
export interface FileDiff {
  /** The file's text at git HEAD, or empty when it is new or the folder isn't a git repository. */
  original: string;
  /** The file's text on disk now, or empty when it no longer exists. */
  modified: string;
  /** Lines added and removed between the two, as git counts them. */
  additions: number;
  deletions: number;
}

/** A subagent's own transcript, as it saved it while it worked. */
export interface AgentTranscript {
  agentId: string;
  agent: string;
  description: string;
  task: string;
  /** `interrupted` when it was running as the app stopped and hasn't been resumed. */
  status: "running" | "completed" | "failed" | "cancelled" | "step-limit" | "interrupted";
  events: CoreEvent[];
  usage: { inputTokens: number; outputTokens: number };
}

/** Where a thread's changed files stand in git, across the project's folders. */
export interface GitState {
  /** Changed files that differ from HEAD, so a commit has something to take. */
  uncommitted: number;
  /**
   * The thread's paths, as the agent wrote them, that differ from HEAD: what the changes bar and review show.
   * Paths outside a git repository are always listed, having no commit to compare with.
   */
  uncommittedPaths: string[];
  /** Commits on the current branches that no remote has yet. */
  unpushed: number;
  /** Whether a folder with unpushed commits has a remote to push to. */
  canPush: boolean;
  /** Whether a repository among the project's folders has a remote, so a commit could be pushed right after. */
  hasRemote: boolean;
}

/** A file a thread changed that another thread working in the same checkout changed too. */
export interface SharedFile {
  /** As the agent wrote it, like the paths of `GitState`. */
  path: string;
  /** The other threads that edited it. */
  threads: { id: string; title: string }[];
  /**
   * Whether this thread's own edits can be committed without the others'. When false, committing the file takes all
   * of its changes.
   */
  separable: boolean;
}

/** What was staged for the agent to commit. */
export interface AgentStaging {
  /** Paths staged, as the agent wrote them; other staged files, when kept, relative to their repository's top. */
  staged: string[];
  /** Changes staged before, which the agent's commit would take too; set, with nothing staged, until the user chooses. */
  otherStaged: string[];
}

export interface ThreadContext {
  system: string;
  tools: { name: string; description: string; schema: unknown }[];
  messages: ContextMessage[];
  /** Per turn, in order, the provider-reported usage of each model call; null for calls made before it was recorded. */
  usage: (StepUsage | null)[][];
  /** Prices of the model the thread runs on now, or null when they aren't known (e.g. a custom model). */
  pricing: ModelPricing | null;
}

/** USD per million tokens. Cache prices are absent when the catalog doesn't list them. */
export interface ModelPricing {
  modelName: string;
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** One thread's model calls on one day, summed. */
export interface UsageEntry {
  /** The local calendar day the calls' turns started on, as YYYY-MM-DD. */
  day: string;
  threadId: string;
  projectId: string;
  usage: StepUsage;
  calls: number;
  /** Some turns predate start times being recorded, so they were dated from the thread instead. */
  approximate: boolean;
}

/** Token use across every thread, by day, for the usage page. */
export interface UsageReport {
  entries: UsageEntry[];
  /** Prices of the model each thread runs on, by thread id; null when the catalog doesn't list them. */
  pricing: Record<string, ModelPricing | null>;
}

/** The agent context for the active project and thread. */
export interface SessionInfo {
  projectId: string | null;
  threadId: string | null;
  modelLabel: string | null;
  /** The model this thread runs on, matching `ModelSummary.id`. */
  modelId: string | null;
  /** The model's context window in tokens. */
  contextWindow: number | null;
  /** The thread model's prices, for showing what the thread cost. Null when the catalog doesn't list them. */
  pricing: ModelPricing | null;
  sandbox: string | null;
  /** Why the agent can't run, e.g. a missing API key or artifact. */
  error: string | null;
  /** Where the fix for `error` lives. */
  errorSource: "project" | "settings" | null;
  /** The thread's events so far, for rebuilding its transcript. */
  events: CoreEvent[];
  /** Messages waiting for the thread's running turn to finish. */
  queued: QueuedMessage[];
}

/** A message the user sent while the agent was working, waiting to go out as the next turn. */
export interface QueuedMessage {
  id: string;
  text: string;
  /** Already saved with the thread, so they're ready when the message goes out. */
  attachments: Attachment[];
  intent?: MessageIntent;
  /** Handed to the running turn to steer it; it leaves the queue once the agent takes it in. */
  steering: boolean;
}

/**
 * A tab beside a thread's conversation. Tabs belong to a checkout, the main one or a worktree, and every thread working
 * there shares them. Each kind is one case of the union; a browser tab would be the next.
 */
export type ToolTab = TerminalTab;

export interface TerminalTab {
  kind: "terminal";
  id: string;
  title: string;
  /** The project folder it started in, as the checkout has it. */
  folder: { name: string; path: string };
  /** The shell's id, for its output and input. A restart gives the tab a new one. */
  terminalId: string;
  /** The shell ended by itself; its output stays until the tab is restarted or closed. */
  exited: boolean;
}

/** The tabs of one checkout: a project's main checkout (`worktreeId` null) or one of its worktrees. */
export interface PlaceTabs {
  projectId: string;
  worktreeId: string | null;
  tabs: ToolTab[];
}

export interface GithubUser {
  login: string;
  avatarUrl: string;
}

/** How the signed-in user is involved in a pull request. */
export type PullRole = "author" | "assignee" | "reviewer";

export type PullState = "open" | "closed" | "merged";

export interface PullSummary {
  /** `owner/name`. */
  repo: string;
  number: number;
  title: string;
  url: string;
  author: GithubUser;
  state: PullState;
  draft: boolean;
  createdAt: number;
  updatedAt: number;
  headRef: string;
  baseRef: string;
  additions: number;
  deletions: number;
  /** GitHub's verdict from reviews so far, or null when no review is required. */
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  roles: PullRole[];
}

/** The pull requests the user opened, is assigned or is asked to review, in a project's GitHub repositories. */
export interface PullList {
  /** The repositories found in the project's folders' remotes, as `owner/name`. */
  repos: string[];
  pulls: PullSummary[];
  /** Why nothing could be listed, e.g. the GitHub CLI isn't installed or signed in. */
  error: string | null;
}

export interface PullFile {
  path: string;
  /** The path before a rename. */
  previousPath: string | null;
  status: "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";
  additions: number;
  deletions: number;
  /** GitHub has no text diff for it, e.g. a binary file or one too large. */
  binary: boolean;
  /** The user marked it viewed on GitHub. */
  viewed: boolean;
}

export interface PullComment {
  /** REST id, for replies. */
  id: number;
  author: GithubUser;
  body: string;
  createdAt: number;
}

/** A conversation on lines of a file. */
export interface PullThread {
  /** GraphQL node id, for resolving. */
  id: string;
  path: string;
  /** "old" for lines the change removed (GitHub's LEFT), "new" for the file as the pull request leaves it. */
  side: "old" | "new";
  /** 1-based, on that side; null when the lines are gone from the latest diff (outdated). */
  line: number | null;
  startLine: number | null;
  resolved: boolean;
  outdated: boolean;
  comments: PullComment[];
}

/** A review or a comment on the pull request itself, in the conversation. */
export interface PullEvent {
  kind: "comment" | "review";
  author: GithubUser;
  body: string;
  createdAt: number;
  /** For reviews: APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED. */
  state?: string;
}

export interface PullDetail extends PullSummary {
  /** GraphQL node id, for marking files viewed. */
  nodeId: string;
  body: string;
  headSha: string;
  /** Where the head branched from the base: what GitHub diffs against. */
  mergeBaseSha: string;
  viewer: string;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  /** The latest commit's checks, or null when it has none. */
  checks: "SUCCESS" | "FAILURE" | "PENDING" | "ERROR" | "EXPECTED" | null;
  reviewers: { user: GithubUser; state: string | null }[];
  files: PullFile[];
  threads: PullThread[];
  events: PullEvent[];
}

/** What a shell has printed so far. */
export interface TerminalSnapshot {
  data: string;
  /** Characters printed since it started; output pushed with a larger `end` came after this snapshot. */
  end: number;
}
