import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, relative } from "node:path";
import { promisify } from "node:util";
import { generateThreadTitle, minimalReasoning, resolveModel, titleModelConfig } from "@rokura/core";
import type { Attachment } from "@rokura/protocol";
import type { AttachmentInput } from "../../shared/inputs";
import type { GitState } from "../../shared/types";
import type { AppContext } from "../app-context";
import { attachmentImage, attachmentPreview, saveAttachment } from "../attachments";
import { gitRoots, reconcile } from "../branch-sync";
import { forkThreadData } from "../fork";
import { currentBranch, git, hasUpstream, headCommit, isRepo } from "../git";
import { locateFile } from "../locate-file";
import {
  commitFiles,
  type OtherThread,
  otherStaged,
  othersOnly,
  plan,
  serially,
  sharedFiles,
  stageFiles,
} from "../thread-commit";
import type { Handlers } from "./register";

type ThreadHandlers = Pick<
  Handlers,
  | "newThread"
  | "openThread"
  | "renameThread"
  | "deleteThread"
  | "forkThread"
  | "archiveThreads"
  | "getSession"
  | "send"
  | "sendMessage"
  | "queueMessage"
  | "queuedMessage"
  | "attachmentPreview"
  | "attachmentImage"
  | "getThreadContext"
  | "getAgentTranscript"
  | "getFileDiff"
  | "getGitState"
  | "commitChanges"
  | "getSharedChanges"
  | "stageForAgent"
  | "pushChanges"
>;

export function threadHandlers(ctx: AppContext): ThreadHandlers {
  const { settings, store } = ctx;
  /** Messages still getting ready to start a turn; a stop in that time cancels them before anything runs. */
  const starting = new Set<{ stopped: boolean }>();

  /** A thread in the project folder works on its branch; while the folder is set to another, the thread waits for it. */
  async function assertCheckedOut(threadId: string): Promise<void> {
    const meta = store.thread(threadId);
    const project = meta && store.project(meta.projectId);
    if (!meta || !project || meta.worktreeId || !meta.branch) return;
    const root = (await gitRoots(project))[0];
    if (!root) return;
    const branch = await currentBranch(root);
    if (branch === meta.branch) return;
    throw new Error(
      `This thread works on ${meta.branch}, which the project folder isn't on. Set the folder's branch to ${meta.branch} to continue it.`,
    );
  }

  return {
    async newThread(projectId, worktreeId) {
      const project = store.project(projectId);
      if (!project) throw new Error("Project not found.");
      if (worktreeId && !project.worktrees?.some((w) => w.id === worktreeId)) throw new Error("Worktree not found.");
      // While the folder shows a worktree's commit there's no branch in it to work on, so the thread starts in that
      // worktree, where its commits land on the branch.
      let place = worktreeId ?? null;
      const showing = project.showing;
      if (!place && showing && project.worktrees?.some((w) => w.id === showing.worktreeId)) {
        const root = (await gitRoots(project))[0];
        const head = root && !(await currentBranch(root)) ? await headCommit(root).catch(() => null) : null;
        if (head === showing.commit) place = showing.worktreeId;
      }
      ctx.activate(projectId, null, place);
    },

    openThread(id) {
      const meta = store.thread(id);
      if (!meta) throw new Error("Thread not found.");
      ctx.activate(meta.projectId, id);
    },

    renameThread(id, title) {
      const trimmed = title.trim();
      if (trimmed) store.updateThread(id, { title: trimmed });
      ctx.broadcastWorkspace();
    },

    deleteThread(id) {
      const meta = store.thread(id);
      if (!meta) return;
      const wasActive = store.activeThreadId === id;
      ctx.threads.discard(id);
      ctx.queue.clear(id);
      store.deleteThread(id);
      if (wasActive) ctx.activate(meta.projectId, null, meta.worktreeId ?? null);
      else ctx.broadcastWorkspace();
    },

    forkThread(id, turns) {
      const meta = store.thread(id);
      if (!meta) throw new Error("Thread not found.");
      const source = ctx.threads.data(id);
      const fork = store.forkThread(id, turns, (forkId) => forkThreadData(source, turns, forkId));
      ctx.activate(fork.projectId, fork.id);
    },

    archiveThreads(ids, archived) {
      const now = Date.now();
      let leftActive: { projectId: string; worktreeId?: string } | null = null;
      for (const id of ids) {
        const meta = store.thread(id);
        if (!meta) continue;
        if (archived) {
          if (ctx.threads.status(id) !== "idle") run(ctx.threads.session(id).handle({ type: "session.cancel" }));
          if (store.activeThreadId === id) leftActive = meta;
        }
        store.updateThread(id, { archivedAt: archived ? now : undefined });
      }
      // An archived thread doesn't stay open; its project gets a blank thread instead.
      if (leftActive) ctx.activate(leftActive.projectId, null, leftActive.worktreeId ?? null);
      else ctx.broadcastWorkspace();
    },

    getSession() {
      ctx.syncFromDisk();
      return ctx.sessionInfo();
    },

    send(msg) {
      if (msg.type === "session.message") throw new Error("Messages are sent with sendMessage.");
      if (msg.type === "session.cancel") for (const s of starting) s.stopped = true;
      const threadId = store.activeThreadId;
      if (!threadId) return;
      run(ctx.threads.session(threadId).handle(msg));
    },

    async sendMessage({ text, attachments, intent }) {
      // The folders a turn works in follow its branch, so settle where the branches are before it starts.
      const attempt = { stopped: false };
      starting.add(attempt);
      try {
        const projectId0 = store.activeThreadId ? store.thread(store.activeThreadId)?.projectId : store.activeProjectId;
        if (projectId0) await reconcile(ctx, projectId0);
      } finally {
        starting.delete(attempt);
      }
      // Stopped before the turn began: nothing ran, so the renderer gives the message back to the user.
      if (attempt.stopped) return false;
      let threadId = store.activeThreadId;
      const created = !threadId;
      if (!threadId) {
        // A blank thread becomes real with its first message.
        const projectId = store.activeProjectId;
        if (!projectId) throw new Error("Create a project to start.");
        ctx.runtime(projectId, null);
        const title = text.trim() || attachments.map((a) => ("path" in a ? basename(a.path) : a.name)).join(", ");
        threadId = store.createThread(
          projectId,
          title,
          settings.modelFor(null)?.id,
          store.draftWorktreeId ?? undefined,
        ).id;
      }
      if (ctx.threads.running(threadId)) throw new Error("The agent is still working.");
      await assertCheckedOut(threadId);
      let saved: Attachment[];
      try {
        saved = saveAttachments(threadId, attachments);
      } catch (err) {
        if (created) {
          ctx.threads.discard(threadId);
          store.deleteThread(threadId);
        }
        throw err;
      }
      if (created) ctx.activate(store.activeProjectId, threadId);
      ctx.startTurn(threadId, { text, attachments: saved, ...(intent ? { intent } : {}) });
      if (created && text.trim()) void retitle(threadId, text);
      return true;
    },

    queueMessage({ text, attachments, intent }) {
      const threadId = store.activeThreadId;
      // Only a thread with a turn running has anything to wait for, so a blank one never queues.
      if (!threadId) throw new Error("There is no thread to queue the message in.");
      const saved = saveAttachments(threadId, attachments);
      ctx.queue.add(threadId, { text, attachments: saved, ...(intent ? { intent } : {}) });
    },

    queuedMessage(threadId, id, action) {
      if (!store.thread(threadId)) throw new Error("Thread not found.");
      if (action === "send") ctx.queue.sendNow(threadId, id);
      else if (action === "steer") ctx.queue.steer(threadId, id);
      else ctx.queue.remove(threadId, id);
    },

    async getThreadContext(threadId) {
      const meta = store.thread(threadId);
      if (!meta) throw new Error("Thread not found.");
      const context = await ctx.threads.context(threadId);
      return { ...context, pricing: ctx.pricing(threadId) };
    },

    getAgentTranscript(threadId, agentId) {
      if (!store.thread(threadId)) throw new Error("Thread not found.");
      const record = store.agentStore(threadId).load(agentId);
      if (!record) return null;
      // A record still marked running belongs to a turn that's no longer going: the app stopped while it worked.
      const live = ctx.threads.status(threadId) !== "idle";
      const status = record.status === "running" && !live ? "interrupted" : record.status;
      const { id, agent, description, task, events, usage } = record;
      return { agentId: id, agent, description, task, status, events, usage };
    },

    async getGitState(threadId, paths) {
      return threadGitState(threadId, threadFolders(threadId), paths);
    },

    async commitChanges(threadId, paths, message, choice = "own") {
      const folders = threadFolders(threadId);
      const byRoot = plan(folders, paths, await shared(threadId, folders, paths), choice);
      let committed = false;
      for (const [root, files] of byRoot) {
        if (!(await isRepo(root))) continue;
        if (await serially(root, () => commitFiles(root, files, message))) committed = true;
      }
      if (!committed) throw new Error("There is nothing to commit.");
      return threadGitState(threadId, folders, paths);
    },

    async getSharedChanges(threadId, paths) {
      const folders = threadFolders(threadId);
      return (await shared(threadId, folders, paths)).map(({ path, threads, separable }) => ({
        path,
        threads,
        separable,
      }));
    },

    async stageForAgent(threadId, paths, choice, others) {
      const folders = threadFolders(threadId);
      const byRoot = plan(folders, paths, await shared(threadId, folders, paths), choice);
      const repos: [string, Parameters<typeof stageFiles>[1]][] = [];
      for (const [root, files] of byRoot) if (await isRepo(root)) repos.push([root, files]);
      // Ask before anything is staged, so going back leaves the index as it was.
      if (!others) {
        const extra = (await Promise.all(repos.map(([root, files]) => otherStaged(root, files)))).flat();
        if (extra.length) return { staged: [], otherStaged: [...new Set(extra)] };
      }
      const staged: string[] = [];
      for (const [root, files] of repos) {
        staged.push(...(await serially(root, () => stageFiles(root, files, others))));
      }
      if (staged.length === 0) throw new Error("There is nothing to commit.");
      return { staged, otherStaged: [] };
    },

    async pushChanges(threadId, paths) {
      const folders = threadFolders(threadId);
      for (const f of folders) {
        if (!(await isRepo(f.path)) || (await unpushed(f.path)) === 0) continue;
        if (await hasUpstream(f.path)) await git(f.path, ["push"]);
        else {
          const remote = (await git(f.path, ["remote"])).split("\n")[0]?.trim();
          if (!remote) throw new Error(`${f.name} has no remote to push to.`);
          await git(f.path, ["push", "-u", remote, "HEAD"]);
        }
      }
      return threadGitState(threadId, folders, paths);
    },

    async getFileDiff(threadId, path) {
      const file = locateFile(threadFolders(threadId), path);
      if (!file) throw new Error(`${path} is outside the project's folders.`);
      const modified = existsSync(file.absolute) ? readFileSync(file.absolute, "utf8") : "";
      const original = await gitHead(file.root, file.absolute);
      return { original, modified, ...(await lineCounts(file.root, file.absolute, original, modified)) };
    },

    attachmentPreview(threadId, id) {
      if (!store.thread(threadId)) return null;
      return attachmentPreview(store.attachmentsDir(threadId), id);
    },

    async attachmentImage(threadId, id) {
      if (!store.thread(threadId)) return null;
      return attachmentImage(store.attachmentsDir(threadId), id);
    },
  };

  /**
   * Replaces a new thread's title, its first message cut short, with one a small model writes.
   * Best effort: on any failure the thread keeps the title it has.
   */
  async function retitle(threadId: string, message: string): Promise<void> {
    const before = store.thread(threadId)?.title;
    try {
      // The small model the user picked, else the thread provider's own small model.
      const chosen = settings.smallModel;
      const config = chosen ?? settings.modelFor(store.thread(threadId)?.modelId);
      const connection = config && settings.connection(config.id);
      if (!connection) return;
      const titleConfig = chosen
        ? minimalReasoning(connection.config)
        : titleModelConfig(ctx.catalog, connection.config);
      const { model, providerOptions } = resolveModel(titleConfig, connection.keys, connection.env);
      const title = await generateThreadTitle({ model, providerOptions, message });
      // The user may have renamed or deleted the thread while the model worked.
      store.refresh();
      const meta = store.thread(threadId);
      if (!title || !meta || meta.title !== before) return;
      store.updateThread(threadId, { title });
      ctx.broadcastWorkspace();
    } catch (err) {
      console.error("Thread title error:", err);
    }
  }

  function saveAttachments(threadId: string, inputs: AttachmentInput[]): Attachment[] {
    const dir = store.attachmentsDir(threadId);
    return inputs.map((a) => saveAttachment(dir, a));
  }

  /** The other threads working in the same checkout, archived ones aside. */
  function otherThreads(threadId: string): OtherThread[] {
    const meta = store.thread(threadId);
    if (!meta) throw new Error("Thread not found.");
    const sameCheckout = (t: typeof meta) =>
      t.id !== threadId &&
      !t.archivedAt &&
      t.projectId === meta.projectId &&
      (t.worktreeId ?? null) === (meta.worktreeId ?? null);
    return store.threads
      .filter(sameCheckout)
      .map((t) => ({ id: t.id, title: t.title, events: ctx.threads.peekEvents(t.id) }));
  }

  /** The thread's files that other threads working in the same checkout changed too. */
  async function shared(threadId: string, folders: Folder[], paths: string[]) {
    return sharedFiles(folders, paths, ctx.threads.peekEvents(threadId), otherThreads(threadId));
  }

  /**
   * Where the thread's files stand in git. A file whose changes are all another thread's now, after this thread's part
   * of it was committed, isn't the thread's to commit any more, so it isn't listed.
   */
  async function threadGitState(threadId: string, folders: Folder[], paths: string[]): Promise<GitState> {
    const state = await gitState(folders, paths);
    const theirs = await othersOnly(folders, state.uncommittedPaths, ctx.threads.peekEvents(threadId), () =>
      otherThreads(threadId),
    );
    if (theirs.size === 0) return state;
    return {
      ...state,
      uncommitted: state.uncommitted - theirs.size,
      uncommittedPaths: state.uncommittedPaths.filter((p) => !theirs.has(p)),
    };
  }

  function threadFolders(threadId: string): Folder[] {
    const meta = store.thread(threadId);
    if (!meta || !store.project(meta.projectId)) throw new Error("Thread not found.");
    return store.mounts(meta.projectId, threadId);
  }
}

type Folder = { name: string; path: string };

/** Commits on HEAD its upstream lacks, or, without one, that no remote branch has. */
async function unpushed(root: string): Promise<number> {
  try {
    const range = (await hasUpstream(root)) ? ["@{u}..HEAD"] : ["HEAD", "--not", "--remotes"];
    return Number((await git(root, ["rev-list", "--count", ...range])).trim()) || 0;
  } catch {
    return 0; // No commits yet.
  }
}

async function gitState(folders: Folder[], paths: string[]): Promise<GitState> {
  const repos = new Map<string, boolean>();
  const uncommittedPaths = (
    await Promise.all(
      paths.map(async (path) => {
        const file = locateFile(folders, path);
        if (!file) return null;
        if (!repos.has(file.root)) repos.set(file.root, await isRepo(file.root));
        // Outside git there is no commit to compare with, so the change stays listed.
        if (!repos.get(file.root)) return path;
        const rel = relative(file.root, file.absolute).split("\\").join("/");
        const out = await git(file.root, ["status", "--porcelain", "--untracked-files=all", "--", rel]).catch(
          () => "x",
        );
        return out.trim() ? path : null;
      }),
    )
  ).filter((p): p is string => p !== null);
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
    const remote = Boolean((await git(f.path, ["remote"]).catch(() => "")).trim());
    hasRemote ||= remote;
    const n = await unpushed(f.path);
    if (n === 0) continue;
    ahead += n;
    if (remote) canPush = true;
  }
  return { uncommitted, uncommittedPaths, unpushed: ahead, canPush, hasRemote };
}

/** Turns can run for minutes, so the IPC call doesn't wait for them; progress arrives as events. */
function run(turn: Promise<void>): void {
  turn.catch((err: Error) => console.error("Session error:", err));
}

const exec = promisify(execFile);

/** The file's contents at HEAD, or "" when git doesn't know it. */
async function gitHead(root: string, absolute: string): Promise<string> {
  try {
    const rel = relative(root, absolute).split("\\").join("/");
    const { stdout } = await exec("git", ["show", `HEAD:./${rel}`], { cwd: root, maxBuffer: 20 * 1024 * 1024 });
    return stdout;
  } catch {
    return "";
  }
}

const lineCount = (text: string) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

/** Lines added and removed since HEAD; a file git doesn't track is all additions, a missing one all deletions. */
async function lineCounts(
  root: string,
  absolute: string,
  original: string,
  modified: string,
): Promise<{ additions: number; deletions: number }> {
  if (original === "") return { additions: lineCount(modified), deletions: 0 };
  if (modified === "") return { additions: 0, deletions: lineCount(original) };
  try {
    const rel = relative(root, absolute).split("\\").join("/");
    const { stdout } = await exec("git", ["diff", "--numstat", "HEAD", "--", rel], { cwd: root });
    const [added, removed] = stdout.split("\t");
    // Binary files show "-"; an unchanged file shows nothing.
    return { additions: Number(added) || 0, deletions: Number(removed) || 0 };
  } catch {
    return { additions: 0, deletions: 0 };
  }
}
