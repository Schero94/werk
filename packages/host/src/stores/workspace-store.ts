import {randomUUID} from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import {basename, dirname, join} from 'node:path';

import type {AgentRecord, AgentStore, SessionOptions} from '@n8n-loop/core';
import type {
  ApprovalPolicy,
  CoreEvent,
  NetworkAccess,
} from '@n8n-loop/protocol';
import type {ProjectInput} from '@n8n-loop/protocol/host-api/inputs';
import {randomProjectIcon} from '@n8n-loop/protocol/host-api/project-icons';
import type {ImportedFrom} from '@n8n-loop/protocol/host-api/thread-bundle';
import type {Project, RepoIdentity} from '@n8n-loop/protocol/host-api/types';

import {hostId} from '../host-id';
import {threadPagesRoot} from '../preview-files';
import {dropSnapshot} from '../snapshot';
import {
  migrateLegacySources,
  normalizeSources,
  type StoredSource,
  type StoredWorktree,
  sandboxMounts,
  toPublicSource,
  worktreeProblem,
} from '../sources';
import {type JournalEntry, recoverThread} from '../thread-recovery';
import {TurnHistory} from '../turn-history';
import {appendLineDurable, readLines, writeFileAtomic} from './durable-file';
import {fileVersion} from './file-version';
import {fromPortable, mapWorktreePaths, toPortable} from './portable-paths';
import {packHistory, unpackHistory} from './thread-packing';

export type History = NonNullable<SessionOptions['history']>;

export type StoredProject = Omit<Project, 'sources' | 'worktrees' | 'cloud'> & {
  sources: StoredSource[];
  /** Absent in projects saved before worktrees existed. */
  worktrees?: StoredWorktree[];
  /** Absent until the project's Cloud is set up. */
  cloud?: StoredCloud;
};

/** A project's Cloud: one machine per project, holding Cloud's checkout and the cloud worktrees. */
export interface StoredCloud {
  state: 'setting-up' | 'ready';
  setupThreadId?: string;
  /** The machine, once it has been made. */
  boxId?: string;
  /** The repository remote the machine was cloned from, so another host can find the machine for the same repo. */
  remote?: string;
  secretFiles: string[];
}

export interface ThreadMeta {
  id: string;
  projectId: string;
  /** The worktree the thread works in; absent for Local, the project's own folders. */
  worktreeId?: string;
  /** Absent for threads on this computer, which is every thread from before cloud sandboxes. */
  placement?: 'cloud';
  /** The cloud thread's box, once it has one. */
  cloudBoxId?: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** The model this thread runs on; absent for threads from before models were per-thread. */
  modelId?: string;
  /** Caps this thread's context window below its model's setting; absent to use the model's. */
  contextLimit?: number;
  archivedAt?: number;
  /** A turn finished while the user wasn't looking at the thread, and they haven't opened it since. */
  unread?: boolean;
  /** Its turn was cut off because the app quit or crashed while it ran, and the user hasn't opened it since. */
  interrupted?: boolean;
  /** The thread this one was forked from, if it was. */
  forkedFrom?: string;
  /** How many of its first turns were copied from the thread it was forked from; their usage counts there. */
  inheritedTurns?: number;
  /** Where it came from, when it was imported from someone's export; its first `imported.turns` turns ran there. */
  imported?: ImportedFrom;
  /** How many of its events have been sent to a sync store. Nothing syncs yet; the cursor is kept for when it does. */
  lastSyncedSeq?: number;
  /**
   * The host allowed to run the thread's turns, so a sync store can keep a single writer. Every thread is owned by the
   * host that made it; absent on threads from before this was recorded, which this host owns.
   */
  owner?: {hostId: string; since: number};
  /** The automation that started it, when it's an automation's run. */
  automationId?: string;
  /** The Factory work it does, when it's a Factory thread: it gets Factory's memory and steps, not n8n Loop's memory. */
  factoryWorkId?: string;
  /** What it may do without asking, in place of the app's policy; set on automations' runs. */
  policy?: ApprovalPolicy;
  /** The MCP servers it gets, by name, in place of every enabled one; set on automations' runs. */
  mcpServers?: string[];
  /** Its model's reasoning effort, in place of the model's setting; set on automations' runs. */
  effort?: string;
  /** Internet access for its commands, in place of the app's; set on automations' runs. */
  network?: NetworkAccess;
}

/** What an automation's run sets on its thread when it's made. */
export type ThreadRunOptions = Pick<
  ThreadMeta,
  | 'automationId'
  | 'factoryWorkId'
  | 'policy'
  | 'mcpServers'
  | 'effort'
  | 'network'
>;

export interface ThreadData {
  history: History;
  events: CoreEvent[];
}

const VERSION = 4;

interface StoredWorkspace {
  /** 1 (absent) stored `folders` on projects; 2 stores `artifacts`; 3 drops the branch each thread was tied to;
   * 4 renames `artifacts` to `sources`. */
  version: number;
  projects: StoredProject[];
  threads: ThreadMeta[];
  activeProjectId: string | null;
  activeThreadId: string | null;
  /** Where the blank thread will work, when it isn't Local. */
  draftWorktreeId?: string | null;
  /** Where the blank thread will run, when it isn't this computer. */
  draftPlacement?: 'cloud' | null;
}

const MAX_TITLE = 60;

/** How recently another copy of the app must have written a turn's journal for the turn to count as still running. */
const LIVE_JOURNAL_MS = 30 * 60_000;

/**
 * How often a running subagent's record is written at most. It's saved after every tool result, whole, and a busy one
 * with a long record would otherwise rewrite and flush megabytes many times a second, blocking the main process.
 * The first save and the last (once it has finished) go straight to disk; a crash loses at most this much progress.
 */
const AGENT_SAVE_MS = 1000;

/** Projects and thread metadata live in one file; each thread's conversation lives in its own. */
export class WorkspaceStore {
  private readonly file: string;
  private readonly threadsDir: string;
  private data: StoredWorkspace = {
    version: VERSION,
    projects: [],
    threads: [],
    activeProjectId: null,
    activeThreadId: null,
  };

  /** The version of the file this copy last read or wrote. */
  private version = 0;

  /** Subagent records waiting for their next write, by file: see AGENT_SAVE_MS. */
  private readonly agentSaves = new Map<
    string,
    {record: AgentRecord | null; timer: NodeJS.Timeout}
  >();

  constructor(
    legacyWorkspace: string | null,
    /** The host's data folder. */
    readonly dataDir: string,
  ) {
    this.file = join(dataDir, 'workspace.json');
    this.threadsDir = join(dataDir, 'threads');

    if (existsSync(this.file)) {
      const parsed = this.read();

      if (parsed) {
        this.data = {...this.data, version: 1, ...parsed};
        if (this.data.version < VERSION) this.migrate();
      }
    } else if (legacyWorkspace) {
      this.createProject({
        name: basename(legacyWorkspace),
        sources: [{kind: 'folder', path: legacyWorkspace}],
      });
    }

    this.checkActive();
    mkdirSync(this.threadsDir, {recursive: true});
    this.markInterrupted();
  }

  /**
   * Flags the threads whose turn was running when the app last stopped, so the sidebar can say so before they're opened.
   * Their journal is still there: a turn that finishes folds it into the thread's file and removes it.
   */
  private markInterrupted(): void {
    let changed = false;

    for (const t of this.data.threads) {
      if (t.interrupted || !existsSync(this.journalFile(t.id))) continue;
      const journal = readLines<JournalEntry>(this.journalFile(t.id));
      if (!journal.length || this.writtenElsewhere(t.id, journal)) continue;
      t.interrupted = true;
      changed = true;
    }

    if (changed) this.save();
  }

  /** Whether another running copy of the app is writing this turn's journal right now. */
  private writtenElsewhere(id: string, journal: JournalEntry[]): boolean {
    const writer = journal.at(-1)?.pid;
    // A recent write is required too, as a process id may have been reused by now.
    const recent =
      Date.now() - fileVersion(this.journalFile(id)) < LIVE_JOURNAL_MS;

    return (
      writer !== undefined &&
      writer !== process.pid &&
      recent &&
      isAlive(writer)
    );
  }

  /**
   * Picks up what another running copy of the app saved, such as a stable build beside the dev server.
   * This copy keeps its own open project and thread while they still exist.
   */
  refresh(): void {
    if (fileVersion(this.file) === this.version) return;
    const parsed = this.read();
    if (!parsed) return;
    const {activeProjectId, activeThreadId, draftWorktreeId, draftPlacement} =
      this.data;

    this.data = {
      ...this.data,
      version: 1,
      ...parsed,
      activeProjectId,
      activeThreadId,
      draftWorktreeId,
      draftPlacement,
    };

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

  /** The worktree a blank thread will be created in, or null for Local. */
  get draftWorktreeId(): string | null {
    return this.data.draftWorktreeId ?? null;
  }

  /** Where a blank thread will run. */
  get draftPlacement(): 'local' | 'cloud' {
    return this.data.draftPlacement ?? 'local';
  }

  /** Where a thread, or the blank one (null), runs. */
  placement(threadId: string | null): 'local' | 'cloud' {
    return threadId
      ? (this.thread(threadId)?.placement ?? 'local')
      : this.draftPlacement;
  }

  project(id: string | null): StoredProject | undefined {
    return this.data.projects.find(p => p.id === id);
  }

  thread(id: string | null): ThreadMeta | undefined {
    return this.data.threads.find(t => t.id === id);
  }

  toPublicProject(p: StoredProject): Project {
    const {cloud, ...rest} = p;

    return {
      ...rest,
      sources: p.sources.map(toPublicSource),
      worktrees: (p.worktrees ?? []).map(w => ({
        ...w,
        name: w.name ?? w.repos[0]?.branch ?? 'Worktree',
        // A cloud worktree's folders are on the machine; whether they're there is found out when it's used.
        problem: w.placement === 'cloud' ? null : worktreeProblem(w, p.sources),
        placement: w.placement ?? 'local',
      })),
      cloud: cloud
        ? {
            state: cloud.state,
            setupThreadId: cloud.setupThreadId ?? null,
            secretFiles: cloud.secretFiles,
          }
        : null,
    };
  }

  /** Changes the project's Cloud record; `null` forgets it. */
  updateCloud(
    projectId: string,
    patch: Partial<StoredCloud> | null,
  ): StoredCloud | undefined {
    this.refresh();
    const project = this.project(projectId);
    if (!project) throw new Error('Project not found');

    if (patch === null) {
      delete project.cloud;
      project.worktrees = (project.worktrees ?? []).filter(
        w => w.placement !== 'cloud',
      );
    } else
      project.cloud = {
        state: 'setting-up',
        secretFiles: [],
        ...project.cloud,
        ...patch,
      };

    this.save();

    return project.cloud;
  }

  /** The folders a thread, or a blank thread of the project, works in: the worktree's copies of git folders, if it has one. */
  mounts(
    projectId: string,
    threadId: string | null,
  ): {name: string; path: string}[] {
    const project = this.project(projectId);
    if (!project) return [];
    // A cloud thread's folders are on its machine, not on this computer.
    if (this.placement(threadId) === 'cloud') return [];
    const worktree = this.worktreeOf(projectId, threadId);

    return sandboxMounts(project.sources, worktree);
  }

  /** A checkout's folders, whether or not a thread works in it: the worktree's copies of git folders, if it is one. */
  checkoutMounts(place: {
    projectId: string;
    worktreeId: string | null;
  }): {name: string; path: string}[] {
    const project = this.project(place.projectId);
    if (!project) throw new Error('Project not found.');
    const worktree = place.worktreeId
      ? project.worktrees?.find(w => w.id === place.worktreeId)
      : undefined;

    if (place.worktreeId && !worktree) throw new Error('Worktree not found.');

    return sandboxMounts(project.sources, worktree);
  }

  /** The worktree a thread, or the project's blank thread (null), works in; undefined for Local or Cloud's checkout. */
  worktreeOf(
    projectId: string,
    threadId: string | null,
  ): StoredWorktree | undefined {
    const worktreeId = threadId
      ? this.thread(threadId)?.worktreeId
      : this.draftWorktreeId;

    return worktreeId
      ? this.project(projectId)?.worktrees?.find(w => w.id === worktreeId)
      : undefined;
  }

  /** Opens a project, and a thread in it or a blank one, which works in `worktreeId` (default: Local). */
  setActive(
    projectId: string | null,
    threadId: string | null,
    worktreeId: string | null = null,
    placement: 'local' | 'cloud' = 'local',
  ): void {
    this.refresh();
    this.data.activeProjectId = projectId;
    this.data.activeThreadId = threadId;
    this.data.draftWorktreeId = threadId ? null : worktreeId;

    this.data.draftPlacement =
      !threadId && placement === 'cloud' ? 'cloud' : null;

    this.checkActive();
    this.save();
  }

  addWorktree(projectId: string, worktree: StoredWorktree): void {
    this.refresh();
    const project = this.project(projectId);
    if (!project) throw new Error('Project not found');
    project.worktrees = [...(project.worktrees ?? []), worktree];
    this.save();
  }

  /** Saves which branches a worktree's repositories now hold, e.g. after a checkout made outside the app. */
  updateWorktreeRepos(
    projectId: string,
    worktreeId: string,
    repos: StoredWorktree['repos'],
  ): void {
    this.refresh();
    const worktree = this.project(projectId)?.worktrees?.find(
      w => w.id === worktreeId,
    );

    if (!worktree) return;
    worktree.repos = repos;
    this.save();
  }

  /** A blank name goes back to the worktree's branch. */
  renameWorktree(projectId: string, worktreeId: string, name: string): void {
    this.refresh();
    const worktree = this.project(projectId)?.worktrees?.find(
      w => w.id === worktreeId,
    );

    if (!worktree) throw new Error('Worktree not found.');
    const trimmed = name.trim();
    if (trimmed) worktree.name = trimmed;
    else delete worktree.name;
    this.save();
  }

  /** Forgets a worktree; its threads move to Local. */
  removeWorktree(projectId: string, worktreeId: string): void {
    this.refresh();
    const project = this.project(projectId);
    if (!project) return;
    project.worktrees = (project.worktrees ?? []).filter(
      w => w.id !== worktreeId,
    );

    for (const t of this.data.threads)
      if (t.worktreeId === worktreeId) delete t.worktreeId;
    this.checkActive();
    this.save();
  }

  /** Points threads at a worktree, or at Local with null. */
  setThreadsWorktree(
    threadIds: readonly string[],
    worktreeId: string | null,
  ): void {
    this.refresh();

    for (const id of threadIds) {
      const t = this.thread(id);
      if (!t) continue;
      if (worktreeId) t.worktreeId = worktreeId;
      else delete t.worktreeId;
    }

    this.save();
  }

  /** A project made without saying anything about its icon gets a random one; a null icon keeps the default. */
  createProject(input: ProjectInput): StoredProject {
    this.refresh();
    const sources = normalizeSources(input.sources, []);
    const icon =
      input.icon === undefined
        ? randomProjectIcon(this.data.projects.map(p => p.icon))
        : input.icon;

    const project: StoredProject = {
      id: randomUUID(),
      name: input.name.trim() || sources[0]?.name || 'Untitled',
      sources,
      ...(icon && {icon}),
      ...(input.warnSharedCommits && {warnSharedCommits: true}),
      ...(input.memoryOff && {memoryOff: true}),
      createdAt: Date.now(),
    };

    this.data.projects.push(project);
    this.save();

    return project;
  }

  /** Returns whether the sources changed. */
  updateProject(id: string, input: ProjectInput): boolean {
    this.refresh();
    const project = this.project(id);
    if (!project) throw new Error('Project not found');
    const sources = normalizeSources(input.sources, project.sources);
    const changed = JSON.stringify(sources) !== JSON.stringify(project.sources);
    project.name = input.name.trim() || sources[0]?.name || project.name;
    project.sources = sources;
    if (input.icon) project.icon = input.icon;
    else if (input.icon === null) delete project.icon;
    if (input.warnSharedCommits) project.warnSharedCommits = true;
    else if (input.warnSharedCommits === false)
      delete project.warnSharedCommits;
    if (input.memoryOff) project.memoryOff = true;
    else if (input.memoryOff === false) delete project.memoryOff;
    this.save();

    return changed;
  }

  /** Records which repository each of a project's folders is; saves only when something changed. */
  setRepoIdentities(
    projectId: string,
    identities: ReadonlyMap<string, RepoIdentity | undefined>,
  ): void {
    this.refresh();
    const project = this.project(projectId);
    if (!project) return;
    let changed = false;

    project.sources = project.sources.map(source => {
      if (!identities.has(source.id)) return source;
      const repo = identities.get(source.id);
      if (JSON.stringify(repo) === JSON.stringify(source.repo)) return source;
      changed = true;
      const {repo: _, ...rest} = source;

      return repo ? {...rest, repo} : rest;
    });

    if (changed) this.save();
  }

  /** Moves the project to `index` in the list, clamped to its ends. */
  moveProject(id: string, index: number): void {
    this.refresh();
    const from = this.data.projects.findIndex(p => p.id === id);
    if (from === -1) throw new Error('Project not found');
    const [project] = this.data.projects.splice(from, 1);
    const to = Math.max(0, Math.min(this.data.projects.length, index));
    this.data.projects.splice(to, 0, project!);
    this.save();
  }

  /** Deletes the project and its threads, returning the deleted thread IDs. */
  deleteProject(id: string): string[] {
    this.refresh();
    const threadIds = this.data.threads
      .filter(t => t.projectId === id)
      .map(t => t.id);

    for (const threadId of threadIds) this.deleteThread(threadId);
    this.data.projects = this.data.projects.filter(p => p.id !== id);
    if (this.data.activeProjectId === id)
      this.data.activeProjectId = this.data.projects[0]?.id ?? null;
    this.save();

    return threadIds;
  }

  createThread(
    projectId: string,
    firstMessage: string,
    modelId?: string,
    worktreeId?: string,
    placement: 'local' | 'cloud' = 'local',
    run?: ThreadRunOptions,
  ): ThreadMeta {
    this.refresh();
    const now = Date.now();
    const line = firstMessage.trim().split('\n')[0]!.trim();
    const title =
      line.length > MAX_TITLE
        ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…`
        : line;

    const thread: ThreadMeta = {
      id: randomUUID(),
      projectId,
      title: title || 'New thread',
      createdAt: now,
      updatedAt: now,
      modelId,
      ...(placement === 'cloud' && {placement: 'cloud' as const}),
      ...(worktreeId && {worktreeId}),
      owner: {hostId: hostId(this.dataDir), since: now},
      ...(run?.automationId && {automationId: run.automationId}),
      ...(run?.factoryWorkId && {factoryWorkId: run.factoryWorkId}),
      ...(run?.policy && {policy: run.policy}),
      ...(run?.mcpServers && {mcpServers: run.mcpServers}),
      ...(run?.effort && {effort: run.effort}),
      ...(run?.network && {network: run.network}),
    };

    this.data.threads.push(thread);
    this.save();

    return thread;
  }

  updateThread(
    id: string,
    patch: Partial<
      Pick<
        ThreadMeta,
        | 'title'
        | 'updatedAt'
        | 'modelId'
        | 'contextLimit'
        | 'archivedAt'
        | 'unread'
        | 'interrupted'
        | 'cloudBoxId'
        | 'policy'
        | 'network'
        | 'mcpServers'
      >
    >,
  ): void {
    this.refresh();
    const thread = this.thread(id);
    if (!thread) return;
    // Marking a thread read that already is, and the like, happens often and needn't rewrite the file.
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (keys.every(k => thread[k] === patch[k])) return;
    Object.assign(thread, patch);
    this.save();
  }

  /**
   * A new thread in the source's project with its first `turns` turns, as `cut` makes them for the new id.
   * Attachments are copied so either thread can be deleted on its own. `title` names it, else it keeps the source's.
   */
  forkThread(
    sourceId: string,
    turns: number,
    cut: (forkId: string) => ThreadData,
    title?: string,
  ): ThreadMeta {
    this.refresh();
    const source = this.thread(sourceId);
    if (!source) throw new Error('Thread not found.');
    const id = randomUUID();
    const data = cut(id);
    const now = Date.now();
    const thread: ThreadMeta = {
      id,
      projectId: source.projectId,
      ...(source.worktreeId && {worktreeId: source.worktreeId}),
      // A fork in the cloud gets its own box, cloned afresh.
      ...(source.placement && {placement: source.placement}),
      title: title ?? source.title,
      createdAt: now,
      updatedAt: now,
      modelId: source.modelId,
      forkedFrom: sourceId,
      inheritedTurns: turns,
      // A fork of an import still starts with their turns, so it keeps where they came from.
      ...(source.imported && {
        imported: {
          ...source.imported,
          turns: Math.min(turns, source.imported.turns),
        },
      }),
    };

    const attachments = this.attachmentsDir(sourceId);
    if (existsSync(attachments))
      cpSync(attachments, this.attachmentsDir(id), {recursive: true});
    // Subagent transcripts too, so the fork can show them and resume an interrupted one.
    const agents = this.agentsDir(sourceId);
    this.flushAgentSaves(agents);
    if (existsSync(agents))
      cpSync(agents, this.agentsDir(id), {recursive: true});
    const imported = this.importedDir(sourceId);
    if (source.imported && existsSync(imported))
      cpSync(imported, this.importedDir(id), {recursive: true});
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
    const projectDir = meta
      ? this.mounts(meta.projectId, id)[0]?.path
      : undefined;

    if (projectDir)
      rmSync(threadPagesRoot(projectDir, id), {recursive: true, force: true});
    // Its snapshots, kept in the repositories it worked in: the worktree's, or the project's own for Local.
    const project = meta ? this.project(meta.projectId) : undefined;
    const worktree = meta?.worktreeId
      ? project?.worktrees?.find(w => w.id === meta.worktreeId)
      : undefined;

    const repoDirs = meta?.worktreeId
      ? (worktree?.repos.map(r => r.path) ?? [])
      : (project?.sources.flatMap(s => (s.kind === 'folder' ? [s.path] : [])) ??
        []);

    for (const dir of repoDirs)
      if (existsSync(dir)) void dropSnapshot(dir, id).catch(() => {});
    this.turnHistory(id).remove();
    this.data.threads = this.data.threads.filter(t => t.id !== id);
    if (this.data.activeThreadId === id) this.data.activeThreadId = null;
    rmSync(this.threadFile(id), {force: true});
    rmSync(this.journalFile(id), {force: true});
    rmSync(this.attachmentsDir(id), {recursive: true, force: true});
    this.dropAgentSaves(this.agentsDir(id));
    rmSync(this.agentsDir(id), {recursive: true, force: true});
    rmSync(this.importedDir(id), {recursive: true, force: true});
    this.save();
  }

  /**
   * Adds a thread imported from someone's export, in `projectId`'s Local checkout, owned by this host, under a new id.
   * `build` writes its files (attachments, subagents, turn history, the bundle's context) into the folders it's given
   * and returns the thread; it appears only once that's done, and when `build` throws nothing is left behind.
   */
  importThread(
    projectId: string,
    build: (dirs: {
      id: string;
      attachments: string;
      agents: string;
      turns: string;
      imported: string;
    }) => {
      title: string;
      modelId?: string;
      contextLimit?: number;
      imported: ImportedFrom;
      interrupted: boolean;
      data: ThreadData;
    },
  ): ThreadMeta {
    this.refresh();
    if (!this.project(projectId)) throw new Error('Project not found.');
    const id = randomUUID();
    const now = Date.now();
    const dirs = {
      id,
      attachments: this.attachmentsDir(id),
      agents: this.agentsDir(id),
      turns: join(this.threadsDir, `${id}.turns`),
      imported: this.importedDir(id),
    };

    let thread: ThreadMeta;

    try {
      const input = build(dirs);
      thread = {
        id,
        projectId,
        title: input.title.slice(0, MAX_TITLE) || 'Imported thread',
        createdAt: now,
        updatedAt: now,
        ...(input.modelId && {modelId: input.modelId}),
        ...(input.contextLimit && {contextLimit: input.contextLimit}),
        inheritedTurns: input.imported.turns,
        imported: input.imported,
        ...(input.interrupted && {interrupted: true}),
        unread: true,
        owner: {hostId: hostId(this.dataDir), since: now},
      };

      // Listed first: saveThread only writes threads it knows.
      this.data.threads.push(thread);
      this.save();
      this.saveThread(id, input.data);
    } catch (err) {
      if (this.data.threads.some(t => t.id === id)) {
        this.data.threads = this.data.threads.filter(t => t.id !== id);
        this.save();
      }

      for (const dir of [
        dirs.attachments,
        dirs.agents,
        dirs.turns,
        dirs.imported,
      ])
        rmSync(dir, {recursive: true, force: true});
      rmSync(this.threadFile(id), {force: true});
      throw err;
    }

    return thread;
  }

  /**
   * Everything stored for a thread, as it stands on disk, for exporting it: the saved file and a running turn's journal
   * as they are (nothing is recovered), and its folders.
   */
  threadSources(id: string): {
    saved: ThreadData;
    journal: JournalEntry[];
    attachments: string;
    agents: string;
    turns: string;
    imported: string;
  } {
    this.flushAgentSaves(this.agentsDir(id));

    return {
      saved: this.readThreadFile(id),
      journal: readLines<JournalEntry>(this.journalFile(id)),
      attachments: this.attachmentsDir(id),
      agents: this.agentsDir(id),
      turns: join(this.threadsDir, `${id}.turns`),
      imported: this.importedDir(id),
    };
  }

  /** What an imported thread brought with it: the exporter's manifest, settings and Context snapshot. */
  importedDir(id: string): string {
    return join(this.threadsDir, `${id}.imported`);
  }

  /** Each of the thread's turns' changes to its files, to rebuild them elsewhere. */
  turnHistory(id: string): TurnHistory {
    return new TurnHistory(join(this.threadsDir, `${id}.turns`), id);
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
    // Another running copy of the app is writing this turn right now; show what's saved without closing it.
    if (this.writtenElsewhere(id, journal)) return saved;
    const {recovered, ...data} = recoverThread(saved, journal);
    if (recovered) this.saveThread(id, data);
    if (journal.length) this.clearJournal(id);

    return data;
  }

  /**
   * The thread's events as they stand on disk, a running turn's journal included, even when another copy of the app is
   * writing it. Only reads: nothing is recovered or saved.
   */
  peekEvents(id: string): CoreEvent[] {
    return recoverThread(
      this.readThreadFile(id),
      readLines<JournalEntry>(this.journalFile(id)),
    ).events;
  }

  /** The thread's history as saved, read only; a running turn's journal isn't replayed. */
  peekHistory(id: string): History {
    return this.readThreadFile(id).history;
  }

  /** The version of the thread's file, to tell whether another copy of the app saved it. */
  threadVersion(id: string): number {
    return fileVersion(this.threadFile(id));
  }

  /** The version of the thread's file and its journal together: what peekEvents reads. */
  eventsVersion(id: string): string {
    return `${fileVersion(this.threadFile(id))}:${fileVersion(this.journalFile(id))}`;
  }

  /** Saves the whole thread, atomically; a running turn's journal is folded in, so it can be cleared after. */
  saveThread(id: string, data: ThreadData): void {
    this.refresh();
    if (!this.thread(id)) return;
    writeFileAtomic(
      this.threadFile(id),
      JSON.stringify({
        history: packHistory(data.history),
        events: compactEvents(data.events),
      }),
    );
  }

  /** Saves a running turn's progress, flushed to disk before it returns. */
  appendJournal(id: string, entry: JournalEntry): void {
    if (!this.thread(id)) return;
    appendLineDurable(
      this.journalFile(id),
      JSON.stringify({...entry, pid: process.pid}),
    );
  }

  clearJournal(id: string): void {
    rmSync(this.journalFile(id), {force: true});
  }

  /** Where a thread's subagents keep their records, one file each. */
  agentStore(threadId: string): AgentStore {
    const file = (agentId: string) => {
      if (!/^[\w-]{1,100}$/.test(agentId))
        throw new Error(`Invalid subagent id "${agentId}".`);

      return join(this.agentsDir(threadId), `${agentId}.json`);
    };

    const write = (path: string, record: AgentRecord) => {
      mkdirSync(this.agentsDir(threadId), {recursive: true});
      writeFileAtomic(path, JSON.stringify(record));
    };

    return {
      load: agentId => {
        const path = file(agentId);
        this.flushAgentSave(path);

        try {
          return JSON.parse(readFileSync(path, 'utf8')) as AgentRecord;
        } catch {
          return undefined;
        }
      },
      save: record => {
        const path = file(record.id);
        const waiting = this.agentSaves.get(path);

        // Finished: written now, along with anything waiting.
        if (record.status !== 'running') {
          if (waiting) clearTimeout(waiting.timer);
          this.agentSaves.delete(path);
          write(path, record);

          return;
        }

        // Saved recently: the latest state goes when the wait is over. The caller goes on adding events to the record
        // and replaces its history at each checkpoint, so a shallow copy keeps the two matching.
        if (waiting) {
          waiting.record = {...record, events: [...record.events]};

          return;
        }

        write(path, record);
        const timer = setTimeout(
          () => this.flushAgentSave(path),
          AGENT_SAVE_MS,
        );

        timer.unref?.();
        this.agentSaves.set(path, {record: null, timer});
      },
    };
  }

  /** Writes a subagent record waiting for its turn, if there is one. */
  private flushAgentSave(path: string): void {
    const waiting = this.agentSaves.get(path);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.agentSaves.delete(path);
    if (!waiting.record) return;

    try {
      mkdirSync(dirname(path), {recursive: true});
      writeFileAtomic(path, JSON.stringify(waiting.record));
    } catch (err) {
      console.error(`Couldn't save the subagent record ${path}:`, err);
    }
  }

  /** Writes the subagent records waiting for their turn, all of them (e.g. before the app quits) or those in `dir`. */
  flushAgentSaves(dir?: string): void {
    // Deleting entries while iterating a Map is safe.
    for (const path of this.agentSaves.keys())
      if (!dir || dirname(path) === dir) this.flushAgentSave(path);
  }

  /** Forgets the subagent records waiting in `dir`, which is being removed. */
  private dropAgentSaves(dir: string): void {
    for (const [path, waiting] of this.agentSaves) {
      if (dirname(path) !== dir) continue;
      clearTimeout(waiting.timer);
      this.agentSaves.delete(path);
    }
  }

  private readThreadFile(id: string): ThreadData {
    const path = this.threadFile(id);
    let text: string;

    try {
      text = readFileSync(path, 'utf8');
    } catch {
      return {history: [], events: []};
    }

    try {
      const data = JSON.parse(text) as Partial<ThreadData>;

      return {
        history: unpackHistory(data.history ?? []),
        events: data.events ?? [],
      };
    } catch (err) {
      // Never overwrite what can't be read: move it aside, where it can still be rescued by hand.
      const aside = join(this.threadsDir, `${id}.corrupt-${Date.now()}.json`);
      console.error(
        `Thread ${id} couldn't be read (${(err as Error).message}); moved it to ${aside}.`,
      );

      renameSync(path, aside);

      return {history: [], events: []};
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
    this.data.projects = this.data.projects.map(p => {
      const legacy = p as StoredProject & {
        folders?: {name: string; path: string}[];
        artifacts?: StoredProject['sources'];
        showing?: unknown;
        folderBranch?: unknown;
      };

      const {
        folders: _,
        artifacts: _a,
        showing: _s,
        folderBranch: _f,
        ...rest
      } = legacy;

      const worktrees = rest.worktrees?.map(w => {
        // Worktrees used to record how they were made, and a branch to send the project folder back to.
        const {origin: _o, ...kept} = w as StoredWorktree & {origin?: unknown};
        const repos = kept.repos.map(r => {
          const {returnBranch: _r, ...repo} = r as typeof r & {
            returnBranch?: unknown;
          };

          return repo;
        });

        return {...kept, repos};
      });

      return {
        ...rest,
        ...(worktrees && {worktrees}),
        sources: migrateLegacySources(legacy) ?? rest.sources,
      };
    });

    // Threads used to be tied to a branch and moved between places after it; now they stay in their place.
    this.data.threads = this.data.threads.map(t => {
      const {branch: _, ...rest} = t as ThreadMeta & {branch?: unknown};

      return rest;
    });

    this.data.version = VERSION;
    this.save();
  }

  private read(): Partial<StoredWorkspace> | undefined {
    this.version = fileVersion(this.file);

    try {
      const parsed = JSON.parse(
        readFileSync(this.file, 'utf8'),
      ) as Partial<StoredWorkspace>;

      return mapWorktreePaths(parsed, p => fromPortable(p, this.dataDir));
    } catch {
      return undefined;
    }
  }

  private checkActive(): void {
    if (!this.project(this.data.activeProjectId))
      this.data.activeProjectId = this.data.projects[0]?.id ?? null;
    if (
      this.thread(this.data.activeThreadId)?.projectId !==
      this.data.activeProjectId
    )
      this.data.activeThreadId = null;
    const draft = this.data.draftWorktreeId;

    if (
      draft &&
      (this.data.activeThreadId ||
        !this.project(this.data.activeProjectId)?.worktrees?.some(
          w => w.id === draft,
        ))
    ) {
      this.data.draftWorktreeId = null;
    }

    if (this.data.activeThreadId) this.data.draftPlacement = null;
  }

  private save(): void {
    const portable = mapWorktreePaths(this.data, p =>
      toPortable(p, this.dataDir),
    );

    // Not indented: it's rewritten whenever a turn starts or ends, and with hundreds of threads indenting doubles the
    // time and size. It still reads as JSON.
    writeFileAtomic(this.file, JSON.stringify(portable));
    this.version = fileVersion(this.file);
  }
}

/** Drops streamed tool output that a later `tool.finished` repeats, and merges consecutive text deltas. */
function compactEvents(events: CoreEvent[]): CoreEvent[] {
  const finished = new Set(
    events.flatMap(e =>
      e.type === 'tool.finished' && e.output !== undefined ? [e.callId] : [],
    ),
  );

  const out: CoreEvent[] = [];

  for (const e of events) {
    if (e.type === 'tool.output' && finished.has(e.callId)) continue;
    const last = out.at(-1);

    if (e.type === 'assistant.delta' && last?.type === 'assistant.delta') {
      // The merged delta takes the last seq it covers: a client that saw it has seen all of it.
      out[out.length - 1] = {...last, text: last.text + e.text, seq: e.seq};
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
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}
