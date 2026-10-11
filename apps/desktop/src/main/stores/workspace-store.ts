import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import type { AgentRecord, AgentStore, SessionOptions } from "@rokura/core";
import type { CoreEvent } from "@rokura/protocol";
import { app } from "electron";
import type { ProjectInput } from "../../shared/inputs";
import type { Project } from "../../shared/types";
import {
  migrateLegacyFolders,
  normalizeArtifacts,
  type StoredArtifact,
  type StoredWorktree,
  sandboxMounts,
  toPublicArtifact,
  worktreeProblem,
} from "../artifacts";
import { threadPreviewRoot } from "../preview-files";
import { type JournalEntry, recoverThread } from "../thread-recovery";
import { appendLineDurable, readLines, writeFileAtomic } from "./durable-file";
import { fileVersion } from "./file-version";

export type History = NonNullable<SessionOptions["history"]>;

export type StoredProject = Omit<Project, "artifacts" | "worktrees"> & {
  artifacts: StoredArtifact[];
  /** Absent in projects saved before worktrees existed. */
  worktrees?: StoredWorktree[];
  /** The worktree whose latest commit the project folder was set to show, and that commit; see `FolderTarget`. */
  showing?: { worktreeId: string; commit: string };
  /** The branch the project folder was on when last looked at, or null when detached; absent until then. A change
   * from it that the app didn't make was made outside it, and the folder's threads follow it. */
  folderBranch?: string | null;
};

export interface ThreadMeta {
  id: string;
  projectId: string;
  /** The worktree the thread works in; absent for the project's current branch. */
  worktreeId?: string;
  /** The branch the thread works on. Where that branch is checked out decides `worktreeId`; see thread-branches.ts. */
  branch?: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** The model this thread runs on; absent for threads from before models were per-thread. */
  modelId?: string;
  archivedAt?: number;
  /** A turn finished while the user wasn't looking at the thread, and they haven't opened it since. */
  unread?: boolean;
  /** The thread this one was forked from, if it was. */
  forkedFrom?: string;
  /** How many of its first turns were copied from the thread it was forked from; their usage counts there. */
  inheritedTurns?: number;
}

export interface ThreadData {
  history: History;
  events: CoreEvent[];
}

const VERSION = 2;

interface StoredWorkspace {
  /** 1 (absent) stored `folders` on projects; 2 stores `artifacts`. */
  version: number;
  projects: StoredProject[];
  threads: ThreadMeta[];
  activeProjectId: string | null;
  activeThreadId: string | null;
  /** Where the blank thread will work, when it isn't the current branch. */
  draftWorktreeId?: string | null;
}

const MAX_TITLE = 60;

/** How recently another copy of the app must have written a turn's journal for the turn to count as still running. */
const LIVE_JOURNAL_MS = 30 * 60_000;

/** Projects and thread metadata live in one file; each thread's conversation lives in its own. */
export class WorkspaceStore {
  private readonly file = join(app.getPath("userData"), "workspace.json");
  private readonly threadsDir = join(app.getPath("userData"), "threads");
  private data: StoredWorkspace = {
    version: VERSION,
    projects: [],
    threads: [],
    activeProjectId: null,
    activeThreadId: null,
  };

  /** The version of the file this copy last read or wrote. */
  private version = 0;

  constructor(legacyWorkspace: string | null) {
    if (existsSync(this.file)) {
      const parsed = this.read();
      if (parsed) {
        this.data = { ...this.data, version: 1, ...parsed };
        if (this.data.version < VERSION) this.migrate();
      }
    } else if (legacyWorkspace) {
      this.createProject({ name: basename(legacyWorkspace), artifacts: [{ kind: "folder", path: legacyWorkspace }] });
    }
    this.checkActive();
    mkdirSync(this.threadsDir, { recursive: true });
  }

  /**
   * Picks up what another running copy of the app saved, such as a stable build beside the dev server.
   * This copy keeps its own open project and thread while they still exist.
   */
  refresh(): void {
    if (fileVersion(this.file) === this.version) return;
    const parsed = this.read();
    if (!parsed) return;
    const { activeProjectId, activeThreadId, draftWorktreeId } = this.data;
    this.data = { ...this.data, version: 1, ...parsed, activeProjectId, activeThreadId, draftWorktreeId };
    if (this.data.version < VERSION) this.migrate();
    this.checkActive();
  }

  get projects(): readonly StoredProject[] {
    return this.data.projects;
  }

  get threads(): readonly ThreadMeta[] {
    return this.data.threads;
  }

  get activeProjectId(): string | null {
    return this.data.activeProjectId;
  }

  get activeThreadId(): string | null {
    return this.data.activeThreadId;
  }

  /** The worktree a blank thread will be created in, or null for the current branch. */
  get draftWorktreeId(): string | null {
    return this.data.draftWorktreeId ?? null;
  }

  project(id: string | null): StoredProject | undefined {
    return this.data.projects.find((p) => p.id === id);
  }

  thread(id: string | null): ThreadMeta | undefined {
    return this.data.threads.find((t) => t.id === id);
  }

  toPublicProject(p: StoredProject): Project {
    return {
      ...p,
      artifacts: p.artifacts.map(toPublicArtifact),
      worktrees: (p.worktrees ?? []).map((w) => ({ ...w, problem: worktreeProblem(w, p.artifacts) })),
    };
  }

  /** The folders a thread, or a blank thread of the project, works in: the worktree's copies of git folders, if it has one. */
  mounts(projectId: string, threadId: string | null): { name: string; path: string }[] {
    const project = this.project(projectId);
    if (!project) return [];
    const worktreeId = threadId ? this.thread(threadId)?.worktreeId : this.draftWorktreeId;
    const worktree = worktreeId ? project.worktrees?.find((w) => w.id === worktreeId) : undefined;
    return sandboxMounts(project.artifacts, worktree);
  }

  /** Opens a project, and a thread in it or a blank one, which works in `worktreeId` (default: the current branch). */
  setActive(projectId: string | null, threadId: string | null, worktreeId: string | null = null): void {
    this.refresh();
    this.data.activeProjectId = projectId;
    this.data.activeThreadId = threadId;
    this.data.draftWorktreeId = threadId ? null : worktreeId;
    this.checkActive();
    this.save();
  }

  addWorktree(projectId: string, worktree: StoredWorktree): void {
    this.refresh();
    const project = this.project(projectId);
    if (!project) throw new Error("Project not found");
    project.worktrees = [...(project.worktrees ?? []), worktree];
    this.save();
  }

  /** Saves which branches a worktree's repositories now hold, after a swap. */
  updateWorktreeRepos(projectId: string, worktreeId: string, repos: StoredWorktree["repos"]): void {
    this.refresh();
    const worktree = this.project(projectId)?.worktrees?.find((w) => w.id === worktreeId);
    if (!worktree) return;
    worktree.repos = repos;
    this.save();
  }

  /** Notes what the project folder is on now, and the worktree it shows, if any; see `StoredProject`. */
  setFolderState(projectId: string, folderBranch: string | null, showing?: StoredProject["showing"]): void {
    this.refresh();
    const project = this.project(projectId);
    if (!project) return;
    project.folderBranch = folderBranch;
    if (showing) project.showing = showing;
    else delete project.showing;
    this.save();
  }

  /** Forgets a worktree; its threads go to the current branch. */
  removeWorktree(projectId: string, worktreeId: string): void {
    this.refresh();
    const project = this.project(projectId);
    if (!project) return;
    project.worktrees = (project.worktrees ?? []).filter((w) => w.id !== worktreeId);
    if (project.showing?.worktreeId === worktreeId) delete project.showing;
    for (const t of this.data.threads) {
      if (t.worktreeId !== worktreeId) continue;
      delete t.worktreeId;
      // The thread now works in the current folder, on whatever is checked out there.
      delete t.branch;
    }
    this.checkActive();
    this.save();
  }

  /** Records the branch each thread works on. */
  setThreadBranches(branches: ReadonlyMap<string, string>): void {
    if (branches.size === 0) return;
    this.refresh();
    for (const [id, branch] of branches) {
      const t = this.thread(id);
      if (t) t.branch = branch;
    }
    this.save();
  }

  /** Points threads at a worktree, or at the current branch with null. */
  setThreadsWorktree(threadIds: readonly string[], worktreeId: string | null): void {
    this.refresh();
    for (const id of threadIds) {
      const t = this.thread(id);
      if (!t) continue;
      if (worktreeId) t.worktreeId = worktreeId;
      else delete t.worktreeId;
    }
    this.save();
  }

  createProject(input: ProjectInput): StoredProject {
    this.refresh();
    const artifacts = normalizeArtifacts(input.artifacts, []);
    const project: StoredProject = {
      id: randomUUID(),
      name: input.name.trim() || artifacts[0]?.name || "Untitled",
      artifacts,
      ...(input.icon && { icon: input.icon }),
      ...(input.warnSharedCommits && { warnSharedCommits: true }),
      createdAt: Date.now(),
    };
    this.data.projects.push(project);
    this.save();
    return project;
  }

  /** Returns whether the artifacts changed. */
  updateProject(id: string, input: ProjectInput): boolean {
    this.refresh();
    const project = this.project(id);
    if (!project) throw new Error("Project not found");
    const artifacts = normalizeArtifacts(input.artifacts, project.artifacts);
    const changed = JSON.stringify(artifacts) !== JSON.stringify(project.artifacts);
    project.name = input.name.trim() || artifacts[0]?.name || project.name;
    project.artifacts = artifacts;
    if (input.icon) project.icon = input.icon;
    else if (input.icon === null) delete project.icon;
    if (input.warnSharedCommits) project.warnSharedCommits = true;
    else if (input.warnSharedCommits === false) delete project.warnSharedCommits;
    this.save();
    return changed;
  }

  /** Deletes the project and its threads, returning the deleted thread IDs. */
  deleteProject(id: string): string[] {
    this.refresh();
    const threadIds = this.data.threads.filter((t) => t.projectId === id).map((t) => t.id);
    for (const threadId of threadIds) this.deleteThread(threadId);
    this.data.projects = this.data.projects.filter((p) => p.id !== id);
    if (this.data.activeProjectId === id) this.data.activeProjectId = this.data.projects[0]?.id ?? null;
    this.save();
    return threadIds;
  }

  createThread(projectId: string, firstMessage: string, modelId?: string, worktreeId?: string): ThreadMeta {
    this.refresh();
    const now = Date.now();
    const line = firstMessage.trim().split("\n")[0]!.trim();
    const title = line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
    const thread: ThreadMeta = {
      id: randomUUID(),
      projectId,
      title: title || "New thread",
      createdAt: now,
      updatedAt: now,
      modelId,
      ...(worktreeId && { worktreeId }),
    };
    this.data.threads.push(thread);
    this.save();
    return thread;
  }

  updateThread(
    id: string,
    patch: Partial<Pick<ThreadMeta, "title" | "updatedAt" | "modelId" | "archivedAt" | "unread">>,
  ): void {
    this.refresh();
    const thread = this.thread(id);
    if (!thread) return;
    Object.assign(thread, patch);
    this.save();
  }

  /**
   * A new thread in the source's project with its first `turns` turns, as `cut` makes them for the new id.
   * Attachments are copied so either thread can be deleted on its own.
   */
  forkThread(sourceId: string, turns: number, cut: (forkId: string) => ThreadData): ThreadMeta {
    this.refresh();
    const source = this.thread(sourceId);
    if (!source) throw new Error("Thread not found.");
    const id = randomUUID();
    const data = cut(id);
    const now = Date.now();
    const thread: ThreadMeta = {
      id,
      projectId: source.projectId,
      ...(source.worktreeId && { worktreeId: source.worktreeId }),
      ...(source.branch && { branch: source.branch }),
      title: source.title,
      createdAt: now,
      updatedAt: now,
      modelId: source.modelId,
      forkedFrom: sourceId,
      inheritedTurns: turns,
    };
    const attachments = this.attachmentsDir(sourceId);
    if (existsSync(attachments)) cpSync(attachments, this.attachmentsDir(id), { recursive: true });
    // Subagent transcripts too, so the fork can show them and resume an interrupted one.
    const agents = this.agentsDir(sourceId);
    if (existsSync(agents)) cpSync(agents, this.agentsDir(id), { recursive: true });
    this.data.threads.push(thread);
    this.save();
    this.saveThread(id, data);
    return thread;
  }

  deleteThread(id: string): void {
    this.refresh();
    // The previews it built in the project: scratch files nothing else uses. Its folders follow its worktree, so they're
    // found before the thread is gone.
    const meta = this.thread(id);
    const projectDir = meta ? this.mounts(meta.projectId, id)[0]?.path : undefined;
    if (projectDir) rmSync(threadPreviewRoot(projectDir, id), { recursive: true, force: true });
    this.data.threads = this.data.threads.filter((t) => t.id !== id);
    if (this.data.activeThreadId === id) this.data.activeThreadId = null;
    rmSync(this.threadFile(id), { force: true });
    rmSync(this.journalFile(id), { force: true });
    rmSync(this.attachmentsDir(id), { recursive: true, force: true });
    rmSync(this.agentsDir(id), { recursive: true, force: true });
    this.save();
  }

  /** Where a thread's attached files are copied. */
  attachmentsDir(id: string): string {
    return join(this.threadsDir, id);
  }

  /**
   * The thread as last saved. When a turn was running as the app quit or crashed, its journal is replayed so the steps it
   * finished are kept, the turn is marked interrupted, and the result is saved in place of the journal.
   */
  loadThread(id: string): ThreadData {
    const saved = this.readThreadFile(id);
    const journal = readLines<JournalEntry>(this.journalFile(id));
    const writer = journal.at(-1)?.pid;
    // Another running copy of the app is writing this turn right now; show what's saved without closing it. A recent
    // write is required too, as a process id may have been reused by now.
    const recent = Date.now() - fileVersion(this.journalFile(id)) < LIVE_JOURNAL_MS;
    if (writer !== undefined && writer !== process.pid && recent && isAlive(writer)) return saved;
    const { recovered, ...data } = recoverThread(saved, journal);
    if (recovered) this.saveThread(id, data);
    if (journal.length) this.clearJournal(id);
    return data;
  }

  /**
   * The thread's events as they stand on disk, a running turn's journal included, even when another copy of the app is
   * writing it. Only reads: nothing is recovered or saved.
   */
  peekEvents(id: string): CoreEvent[] {
    return recoverThread(this.readThreadFile(id), readLines<JournalEntry>(this.journalFile(id))).events;
  }

  /** The version of the thread's file, to tell whether another copy of the app saved it. */
  threadVersion(id: string): number {
    return fileVersion(this.threadFile(id));
  }

  /** Saves the whole thread, atomically; a running turn's journal is folded in, so it can be cleared after. */
  saveThread(id: string, data: ThreadData): void {
    this.refresh();
    if (!this.thread(id)) return;
    writeFileAtomic(this.threadFile(id), JSON.stringify({ history: data.history, events: compactEvents(data.events) }));
  }

  /** Saves a running turn's progress, flushed to disk before it returns. */
  appendJournal(id: string, entry: JournalEntry): void {
    if (!this.thread(id)) return;
    appendLineDurable(this.journalFile(id), JSON.stringify({ ...entry, pid: process.pid }));
  }

  clearJournal(id: string): void {
    rmSync(this.journalFile(id), { force: true });
  }

  /** Where a thread's subagents keep their records, one file each. */
  agentStore(threadId: string): AgentStore {
    const file = (agentId: string) => {
      if (!/^[\w-]{1,100}$/.test(agentId)) throw new Error(`Invalid subagent id "${agentId}".`);
      return join(this.agentsDir(threadId), `${agentId}.json`);
    };
    return {
      load: (agentId) => {
        try {
          return JSON.parse(readFileSync(file(agentId), "utf8")) as AgentRecord;
        } catch {
          return undefined;
        }
      },
      save: (record) => {
        mkdirSync(this.agentsDir(threadId), { recursive: true });
        writeFileAtomic(file(record.id), JSON.stringify(record));
      },
    };
  }

  private readThreadFile(id: string): ThreadData {
    const path = this.threadFile(id);
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      return { history: [], events: [] };
    }
    try {
      const data = JSON.parse(text) as Partial<ThreadData>;
      return { history: data.history ?? [], events: data.events ?? [] };
    } catch (err) {
      // Never overwrite what can't be read: move it aside, where it can still be rescued by hand.
      const aside = join(this.threadsDir, `${id}.corrupt-${Date.now()}.json`);
      console.error(`Thread ${id} couldn't be read (${(err as Error).message}); moved it to ${aside}.`);
      renameSync(path, aside);
      return { history: [], events: [] };
    }
  }

  private threadFile(id: string): string {
    return join(this.threadsDir, `${id}.json`);
  }

  /** A running turn's steps, one line each, until the turn finishes and the thread's file takes them in. */
  private journalFile(id: string): string {
    return join(this.threadsDir, `${id}.journal.jsonl`);
  }

  private agentsDir(id: string): string {
    return join(this.threadsDir, `${id}.agents`);
  }

  private migrate(): void {
    this.data.projects = this.data.projects.map((p) => {
      const legacy = p as StoredProject & { folders?: { name: string; path: string }[] };
      const artifacts = migrateLegacyFolders(legacy);
      if (!artifacts) return p;
      const { folders: _, ...rest } = legacy;
      return { ...rest, artifacts };
    });
    this.data.version = VERSION;
    this.save();
  }

  private read(): Partial<StoredWorkspace> | undefined {
    this.version = fileVersion(this.file);
    try {
      return JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return undefined;
    }
  }

  private checkActive(): void {
    if (!this.project(this.data.activeProjectId)) this.data.activeProjectId = this.data.projects[0]?.id ?? null;
    if (this.thread(this.data.activeThreadId)?.projectId !== this.data.activeProjectId) this.data.activeThreadId = null;
    const draft = this.data.draftWorktreeId;
    if (
      draft &&
      (this.data.activeThreadId || !this.project(this.data.activeProjectId)?.worktrees?.some((w) => w.id === draft))
    ) {
      this.data.draftWorktreeId = null;
    }
  }

  private save(): void {
    writeFileAtomic(this.file, JSON.stringify(this.data, null, 2));
    this.version = fileVersion(this.file);
  }
}

/** Drops streamed tool output that a later `tool.finished` repeats, and merges consecutive text deltas. */
function compactEvents(events: CoreEvent[]): CoreEvent[] {
  const finished = new Set(
    events.flatMap((e) => (e.type === "tool.finished" && e.output !== undefined ? [e.callId] : [])),
  );
  const out: CoreEvent[] = [];
  for (const e of events) {
    if (e.type === "tool.output" && finished.has(e.callId)) continue;
    const last = out.at(-1);
    if (e.type === "assistant.delta" && last?.type === "assistant.delta") {
      out[out.length - 1] = { ...last, text: last.text + e.text };
      continue;
    }
    out.push(e);
  }
  return out;
}

/** Whether a process is running, e.g. another copy of the app. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
