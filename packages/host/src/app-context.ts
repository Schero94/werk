import {copyFileSync, existsSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';

import {
  agentTools,
  RUNNER_AGENT,
  appTools,
  askUserTools,
  type Catalog,
  memoryTools,
  mergeProviders,
  scanSkills,
  type SettingsHost,
  skillsForSession,
  snapshotCatalog,
} from '@n8n-loop/core';
import {
  type McpProject,
  McpRegistry,
  McpService,
  mcpAppTool,
} from '@n8n-loop/mcp';
import {memoryScopeKey, type MemoryStore} from '@n8n-loop/protocol';
import type {Automation} from '@n8n-loop/protocol/host-api/automations';
import type {
  ModelPricing,
  SessionInfo,
  Workspace,
} from '@n8n-loop/protocol/host-api/types';

import {saveAttachment} from './attachments';
import {automationRunGuidance} from './automation-run';
import {AutomationScheduler} from './automations';
import {browserTools} from './browser';
import {ThemeChoices} from './canvas-theme';
import {CloudThreads} from './cloud';
import {codeGuideTools} from './code-guide';
import {Dreamer} from './dreaming';
import type {HostEnv} from './env';
import type {HostEvents} from './events';
import {factoryOf} from './factory';
import {FileWatch} from './file-watch';
import {GitQueue, type GitPlace} from './git-queue';
import {invalidateSessions} from './handlers/mcp-handlers';
import {applySettings} from './handlers/settings-handlers';
import {threadWorktreeHost} from './handlers/worktree-handlers';
import {
  longTermForObserver,
  memoryOn,
  projectMemoryScopes,
} from './long-term-memory';
import {importLegacyMemory} from './memory-import';
import {goneFromCode, readMemorySource} from './memory-source';
import {MemoryWatch} from './memory-watch';
import {MemoryCallLog} from './memory-watch/call-log';
import {eventsTranscript} from './memory-watch/transcript';
import {MessageQueue, type OutgoingMessage} from './message-queue';
import {pageTools} from './page';
import {
  CloudSetupError,
  ProjectError,
  resolveRuntime,
  resolveSubagentModel,
} from './runtime';
import {SkillWatch} from './skill-watch';
import {sandboxMounts} from './sources';
import {JsonMemoryStore} from './stores/memory-store';
import type {SettingsStore} from './stores/settings-store';
import {SkillStores} from './stores/skill-store';
import type {WorkspaceStore} from './stores/workspace-store';
import {ThreadRegistry} from './thread-registry';
import {localThreadRepos} from './thread-repos';
import {ThreadSnapshots} from './thread-snapshots';
import type {LiveRepo} from './turn-history';

/** Recent threads read once to start the counts of everyday words in messages and commands. */
const WORD_COUNT_THREADS = 150;

/** A checkout: a project's main one (`worktreeId` null) or one of its worktrees. */
export interface Place {
  projectId: string;
  worktreeId: string | null;
}

/**
 * What lives beside a checkout only on the computer running the host (terminal tabs and their shells on desktop). The
 * host tells it when a checkout goes away; a headless host has none.
 */
export interface LocalPlaces {
  closePlace(place: Place): void;
  closeProject(projectId: string): void;
}

/** Everything host handlers work with: the stores, live threads, and the views pushed to clients. */
export class AppContext {
  /** The bundled catalog until models.dev has been fetched or read from cache. */
  catalog: Catalog = snapshotCatalog();
  readonly threads: ThreadRegistry;
  /** A workspace push for a status change is already on its way. */
  private statusPushPending = false;
  /** Messages sent while a thread's agent was working. */
  readonly queue: MessageQueue;
  /** Git changes waiting for their places' threads to finish their turns. */
  readonly gitQueue: GitQueue;
  /** One for the app, so a global server runs once for every project. */
  readonly mcp: McpService;
  /** The folders the open file tree shows, watched for changes. */
  readonly fileWatch: FileWatch;
  /** Local-only things kept per checkout, e.g. desktop's terminal tabs; set by the app that runs the host. */
  places: LocalPlaces | undefined;
  /** Each thread's files, saved to a git ref after its turns, and each turn's changes. */
  readonly snapshots: ThreadSnapshots;
  /** Long-term memory: facts every thread of every project can use, kept by the host. */
  readonly memory: MemoryStore;
  /** Tidies long-term memory once a day, as proposals the user approves. */
  readonly dreamer: Dreamer;
  /** Skills the agent learned for each project, kept in the data folder rather than the repository. */
  readonly learnedSkills: SkillStores;
  /** Records how each use of a skill went, for the daily pass. */
  readonly skillWatch: SkillWatch;
  /** The single gate for background memory writes, and the triggers that feed it. */
  readonly memoryWatch: MemoryWatch;
  /** Every model call memory makes, for what it costs and how it fails. */
  readonly memoryCalls: MemoryCallLog;
  /** Cloud threads' sandboxes, one box each. */
  readonly cloud: CloudThreads;
  /** Saved prompts that run on a schedule, each run in a thread of its own. */
  readonly automations: AutomationScheduler;
  /** The canvas style the user named for each project. */
  readonly themeChoices: ThemeChoices;
  /** Settings as the agent's tool sees and changes them: through the same handler as the settings page. */
  readonly settingsHost: SettingsHost = {
    view: () => this.settings.toPublic(this.catalog),
    modelFor: threadId =>
      this.settings.modelFor(
        threadId ? this.store.thread(threadId)?.modelId : undefined,
      )?.id ?? null,
    catalog: () => this.catalog,
    handle: req => applySettings(this, req),
  };

  constructor(
    readonly settings: SettingsStore,
    readonly store: WorkspaceStore,
    /** Where the host runs: its data folder, secrets, and the desktop when there is one. */
    readonly env: HostEnv,
    /** Pushes to every connected client: the window, and later remote ones. */
    readonly events: HostEvents,
  ) {
    const push = events.push.bind(events);
    this.themeChoices = new ThemeChoices(
      join(env.dataDir, 'canvas-themes.json'),
    );

    this.cloud = new CloudThreads(settings, store, env, (threadId, message) =>
      push('cloudProgress', {threadId, message}),
    );

    this.mcp = new McpService({
      secrets: settings.mcpSecrets,
      auth: settings.mcpAuth,
      openUrl: url => {
        if (env.desktop) void env.desktop.openExternal(url);
        else console.log(`Open this link to sign in: ${url}`);
      },
      autoStart: true,
      findIcons: true,
      registry: new McpRegistry(),
      onChange: () => push('mcpChanged', null),
    });

    this.memoryCalls = new MemoryCallLog(env.dataDir);
    const memory = new JsonMemoryStore(env, () => settings.secretValues());
    this.memory = memory;
    this.learnedSkills = new SkillStores(env.dataDir, () =>
      settings.secretValues(),
    );

    this.skillWatch = new SkillWatch({
      storeFor: threadId => {
        const projectId = store.thread(threadId)?.projectId;

        return projectId ? this.learnedFor(projectId) : undefined;
      },
      // A Factory turn ending says nothing; whether the host accepted the step does, and Factory records that.
      skip: threadId => !!store.thread(threadId)?.factoryWorkId,
    });

    this.fileWatch = new FileWatch(
      dirs => push('filesChanged', {dirs}),
      () => push('filesChanged', {failed: true}),
    );

    this.memory.watch(() => push('memoryChanged', null));
    this.dreamer = new Dreamer({
      env,
      memory: this.memory,
      scopes: async () => [
        {kind: 'user'},
        ...store.projects.flatMap(p => {
          if (!memoryOn(store, p.id)) return [];
          const s = projectMemoryScopes(store, p.id);

          return [s.project, ...s.alsoRead];
        }),
        ...(await this.memory.scopes())
          .map(s => s.scope)
          .filter(s => s.kind === 'system'),
      ],
      readSource: async (scope, from) => readMemorySource(store, scope, from),
      skills: async scope => {
        const project = store.projects.find(
          p =>
            memoryOn(store, p.id) &&
            memoryScopeKey(projectMemoryScopes(store, p.id).project) ===
              memoryScopeKey(scope),
        );

        if (!project) return undefined;
        const dirs = this.mcpProject(project.id)?.dirs ?? [];
        const others = [
          ...(
            await scanSkills(dirs, undefined, this.env.appSkillsDir)
          ).values(),
        ].map(s => ({name: s.name, description: s.description}));

        return {store: this.learnedSkills.for(scope), others};
      },
      gone: (scope, entries) => goneFromCode(store, scope, entries),
      // Asked when a run starts, by which time the watch exists.
      seen: () => this.memoryWatch.seen(),
      recentThreads: async (scope, since) =>
        store.threads
          .filter(t => t.updatedAt >= since && !t.archivedAt)
          .filter(t => {
            if (scope.kind === 'user') return true;
            if (scope.kind === 'system') return false;
            const s = projectMemoryScopes(store, t.projectId);

            return [s.project, ...s.alsoRead].some(
              x => memoryScopeKey(x) === memoryScopeKey(scope),
            );
          })
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map(t => t.id),
      model: () => {
        for (const p of store.projects) {
          try {
            const m = this.runtime(p.id, null).memoryModel;
            if (m) return m;
          } catch {
            // No model for this project yet; try the next.
          }
        }

        return undefined;
      },
      transcript: async threadId => {
        try {
          return eventsTranscript(store.loadThread(threadId).events);
        } catch {
          return undefined;
        }
      },
    });

    this.dreamer.start();

    this.memoryWatch = new MemoryWatch({
      dataDir: env.dataDir,
      memory: this.memory,
      mode: () => settings.memoryWatch,
      memoryOn: projectId => memoryOn(store, projectId),
      scopes: projectId => projectMemoryScopes(store, projectId),
      rules: () => settings.rules,
      secrets: () => settings.secretValues(),
      projectOf: threadId => store.thread(threadId)?.projectId,
      agentSavesFreely: () => !settings.memoryAskFirst,
      model: (projectId, threadId) => {
        try {
          return this.runtime(projectId, threadId).memoryModel;
        } catch {
          return undefined;
        }
      },
    });

    // Fills the counts of everyday words from recent threads, once, a thread at a time so the app stays responsive.
    if (this.memoryWatch.needsWordCounts()) {
      const recent = [...store.threads]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, WORD_COUNT_THREADS);

      const next = (i: number) => {
        const meta = recent[i];
        if (!meta) return this.memoryWatch.countedWords();

        try {
          this.memoryWatch.countThread(meta.id, store.peekEvents(meta.id));
        } catch {
          // A thread that can't be read is skipped.
        }

        setTimeout(() => next(i + 1), 50).unref?.();
      };

      setTimeout(() => next(0), 10_000).unref?.();
    }

    // Memory an earlier copy of the app's data left behind, taken in once.
    for (const legacyDir of env.legacyDataDirs ?? [])
      void importLegacyMemory({
        legacyDir,
        dataDir: env.dataDir,
        memory,
        watch: this.memoryWatch,
        remotes: store.projects.flatMap(p =>
          p.sources.flatMap(s =>
            s.kind === 'folder' && s.repo?.remote
              ? [{path: s.path, remote: s.repo.remote}]
              : [],
          ),
        ),
      })
        .then(done => {
          if (done)
            console.info(
              `[memory] took in ${done.entries} entries from ${legacyDir} (${done.moved} moved to a renamed repository, ${done.rejections} rejections).`,
            );
        })
        .catch(error =>
          console.warn(`[memory] could not take in ${legacyDir}:`, error),
        );

    this.snapshots = new ThreadSnapshots(store, settings, threadId =>
      this.threadRepos(threadId),
    );

    this.threads = new ThreadRegistry({
      settings,
      store,
      runtime: (projectId, threadId) => this.runtime(projectId, threadId),
      images: this.env.images,
      longTerm: {
        // Factory work keeps Factory's own memory, in its context, and adds nothing to n8n Loop's.
        render: async (projectId, threadId) =>
          !memoryOn(store, projectId) ||
          factoryOf(this).isFactoryThread(threadId)
            ? ''
            : longTermForObserver(
                this.memory,
                projectMemoryScopes(store, projectId),
              ),
        durable: (projectId, threadId, candidates) => {
          if (!factoryOf(this).isFactoryThread(threadId))
            this.memoryWatch.observed(projectId, threadId, candidates);
        },
      },
      extraTools: async (projectId, threadId, sessionSandbox) => {
        const project = this.mcpProject(projectId) ?? {id: projectId, dirs: []};
        const onChanged = () => invalidateSessions(this);
        const factory = factoryOf(this);
        const factoryWork = factory.isFactoryThread(threadId);

        const [skills, mcp, memory] = await Promise.all([
          skillsForSession(
            project.dirs,
            undefined,
            this.env.appSkillsDir,
            ((store = this.learnedFor(projectId)) =>
              store && {store, threadId})(),
          ),
          // An automation's run gets only the servers it was given.
          this.mcp.forSession(store.thread(threadId)?.mcpServers),
          memoryOn(store, projectId) && !factoryWork
            ? memoryTools({
                store: this.memory,
                threadId,
                askFirst: () => settings.memoryAskFirst,
                gate: write =>
                  this.memoryWatch.fromAgent({...write, projectId, threadId}),
                strength: () => this.memoryWatch.strengths(),
                everyday: () => this.memoryWatch.everyday(),
                // Read with a message too short to say what it is about. "New thread" says nothing either.
                subject: () => {
                  const title = store.thread(threadId)?.title;

                  return title && title !== 'New thread' ? title : undefined;
                },
                ...projectMemoryScopes(store, projectId),
              })
            : undefined,
        ]);

        // Subagents run on the model picked for them, else the thread's, and save their progress with the thread
        // so they can be resumed.
        const runtime = this.runtime(projectId, threadId);
        const {model, modelName, providerOptions, modelHarness} =
          resolveSubagentModel(settings) ?? runtime;

        // One sandbox per thread: subagents and pages see the folders the session sees, including after it
        // moves to a worktree mid-turn.
        const sandbox = sessionSandbox ?? runtime.sandbox;

        return mergeProviders(
          agentTools({
            model,
            modelName,
            providerOptions,
            modelHarness,
            sandbox,
            // The MCP servers this thread has; subagents get their read-only tools.
            services: mcp.deferred ?? [],
            // Factory work may start a subagent that runs things, to rerun its proof.
            ...(store.thread(threadId)?.factoryWorkId && {
              extraTypes: {runner: RUNNER_AGENT},
            }),
            store: store.agentStore(threadId),
            parentId: threadId,
          }),
          skills,
          mcp,
          askUserTools(),
          automationRunGuidance(() => this.automations.view(), threadId),
          ...[factory.tools(threadId)].filter(x => x !== undefined),
          codeGuideTools({threadDir: store.attachmentsDir(threadId)}),
          pageTools({
            threadId,
            threadDir: store.attachmentsDir(threadId),
            sandbox,
            designDir: project.dirs[0],
            choices: this.themeChoices,
            inspect: this.env.desktop?.inspectPage,
          }),
          ...(this.env.desktop?.browser
            ? [
                browserTools({
                  browser: this.env.desktop.browser.forThread(threadId),
                  threadDir: store.attachmentsDir(threadId),
                }),
              ]
            : []),
          appTools({
            mcp: mcpAppTool({service: this.mcp, onChanged}),
            settings: {host: this.settingsHost, threadId},
            // Cloud threads move between worktrees from the workspace bar only, for now.
            ...(store.thread(threadId)?.placement !== 'cloud' && {
              worktree: threadWorktreeHost(this, threadId),
            }),
          }),
          ...(memory ? [memory] : []),
        );
      },
      onEvent: event => {
        push('event', event);
        this.queue.onEvent(event);
      },
      onThreadEvent: (threadId, event) => {
        this.memoryWatch.onEvent(threadId, event);
        this.skillWatch.onEvent(threadId, event);
        this.automations.onThreadEvent(threadId, event);
        factoryOf(this).onThreadEvent(threadId, event);
      },
      onTurnFinished: threadId => {
        void this.snapshots.request(threadId);
        factoryOf(this).onTurnFinished(threadId);
        // The setup thread's first turn getting to the end means the machine is ready for every later cloud thread.
        const meta = store.thread(threadId);
        const cloud = meta && store.project(meta.projectId)?.cloud;
        if (
          meta &&
          cloud?.state === 'setting-up' &&
          cloud.setupThreadId === threadId
        )
          store.updateCloud(meta.projectId, {state: 'ready'});
        // Unread unless the user is looking at it right now; the renderer chimes when a thread turns unread.
        // Factory work finishing a step is routine: only a wait on the user or a failure is news.
        const quiet =
          !!meta?.factoryWorkId && !factoryOf(this).needsUser(threadId);

        if (!quiet && !this.isWatching(threadId))
          store.updateThread(threadId, {unread: true});
      },
      onAttention: threadId => {
        if (this.isWatching(threadId)) return;
        store.updateThread(threadId, {unread: true});
        this.broadcastWorkspace();
      },
      // Several threads changing at once (or a turn ending, then being marked unread) go out as one workspace push.
      onStatusChanged: () => {
        if (this.statusPushPending) return;
        this.statusPushPending = true;
        setImmediate(() => {
          this.statusPushPending = false;
          // A thread going quiet may be the last one a git change waits for.
          this.gitQueue.check();
          this.broadcastWorkspace();
        });
      },
      onThreadChanged: threadId => {
        if (store.activeThreadId === threadId) this.broadcastSession();
      },
      onTurnWithdrawn: (threadId, empty) => {
        if (!empty) return;
        // A thread whose only message was taken back was never really started: go back to a blank one. After the
        // session has finished winding down the turn.
        setImmediate(() => {
          const meta = store.thread(threadId);
          if (!meta || this.threads.running(threadId)) return;
          const wasActive = store.activeThreadId === threadId;
          this.threads.discard(threadId);
          this.queue.clear(threadId);
          store.deleteThread(threadId);
          if (wasActive)
            this.activate(meta.projectId, null, meta.worktreeId ?? null);
          else this.broadcastWorkspace();
        });
      },
    });

    this.gitQueue = new GitQueue({
      busy: place =>
        this.threadsIn(place).filter(id => this.threads.status(id) !== 'idle'),
      placeOf: threadId => {
        const t = store.thread(threadId);
        if (!t) return undefined;
        const worktreeId = t.worktreeId ?? null;
        const w =
          worktreeId &&
          store.project(t.projectId)?.worktrees?.find(x => x.id === worktreeId);

        return {
          projectId: t.projectId,
          worktreeId,
          placement: (w ? w.placement : t.placement) ?? 'local',
        };
      },
      cancel: threadId => void this.threads.session(threadId).cancel(),
      onChanged: () => this.broadcastWorkspace(),
      onFinished: outcome => push('gitJobFinished', outcome),
      onReleased: place => {
        for (const id of this.threadsIn(place)) this.queue.resume(id);
      },
    });

    this.queue = new MessageQueue({
      running: threadId => this.threads.running(threadId),
      held: threadId => this.gitQueue.holds(threadId),
      start: (threadId, message) => this.startTurn(threadId, message),
      steer: (threadId, {text, attachments}) =>
        this.threads.session(threadId).steer(text, attachments),
      unsteer: (threadId, index) =>
        this.threads.session(threadId).unsteer(index),
      cancel: threadId => this.threads.session(threadId).cancel(),
      onChanged: (threadId, queued) => push('queueChanged', {threadId, queued}),
    });

    this.automations = new AutomationScheduler({
      dataDir: env.dataDir,
      projectExists: projectId => !!store.project(projectId),
      startRun: automation => this.startAutomationRun(automation),
      busy: threadId => this.threads.status(threadId) !== 'idle',
      threadExists: threadId => !!store.thread(threadId),
      events: threadId => this.threads.peekEvents(threadId),
      saveFile: (dir, input) => saveAttachment(dir, input, env.images),
      automationOf: threadId => store.thread(threadId)?.automationId,
      markUnread: threadId => {
        if (this.isWatching(threadId)) return;
        store.updateThread(threadId, {unread: true});
        this.broadcastWorkspace();
      },
      notify: ({title, body, threadId}) => {
        if (!env.desktop?.notify || env.desktop.isFocused()) return;
        env.desktop.notify({
          title,
          body,
          ...(threadId && {
            onClick: () => {
              const meta = store.thread(threadId);
              if (meta) this.activate(meta.projectId, threadId);
            },
          }),
        });
      },
      changed: () => push('automationsChanged', null),
    });

    this.automations.start();
    factoryOf(this).startWatching();
  }

  /**
   * Makes an automation's run: a thread in its project that keeps the automation's model, policy and MCP servers, and
   * starts its turn without opening it. Throws, before making the thread, when the project can't run (no model or key).
   */
  private startAutomationRun(automation: Automation): string {
    const {store, settings} = this;
    const model = automation.modelId
      ? settings.model(automation.modelId)
      : settings.modelFor(null);

    if (!model)
      throw new Error(
        automation.modelId
          ? 'Its model was removed from Settings.'
          : 'There is no model to run it on. Add one in Settings.',
      );
    // Throws, saying why, when the project has no folder or the model has no key.
    this.runtime(automation.projectId, null);

    const placement = this.env.cloudOnly ? 'cloud' : 'local';
    const thread = store.createThread(
      automation.projectId,
      automation.name,
      model.id,
      undefined,
      placement,
      {
        automationId: automation.id,
        policy: automation.policy,
        ...(automation.mcpServers && {mcpServers: automation.mcpServers}),
        ...(automation.effort && {effort: automation.effort}),
        ...(automation.network && {network: automation.network}),
      },
    );

    try {
      const attachments = automation.attachments ?? [];
      const from = this.automations.filesDir(automation.id);
      const to = store.attachmentsDir(thread.id);

      // Each run gets its own copies, so the thread keeps them if the automation's files change.
      if (attachments.length) mkdirSync(to, {recursive: true});

      for (const a of attachments) {
        if (!existsSync(join(from, a.id)))
          throw new Error(`Its file ${a.name} is missing. Attach it again.`);
        copyFileSync(join(from, a.id), join(to, a.id));
      }

      this.startTurn(thread.id, {text: automation.prompt, attachments});
    } catch (err) {
      this.threads.discard(thread.id);
      store.deleteThread(thread.id);
      throw err;
    }

    this.broadcastWorkspace();

    return thread.id;
  }

  /** The ids of a project's threads working in a place: a worktree, or a machine's main checkout. */
  threadsIn(place: GitPlace): string[] {
    return this.store.threads
      .filter(
        t =>
          t.projectId === place.projectId &&
          (t.worktreeId ?? null) === place.worktreeId &&
          (place.worktreeId !== null ||
            (t.placement ?? 'local') === place.placement),
      )
      .map(t => t.id);
  }

  /** The repositories a thread works in, wherever it runs. */
  threadRepos(threadId: string): Promise<LiveRepo[]> {
    const meta = this.store.thread(threadId);
    if (meta?.placement === 'cloud')
      return this.cloud.repos(meta.projectId, threadId).catch(() => []);

    return localThreadRepos(this.store, threadId);
  }

  /** Starts a turn in the thread with a message whose attachments are already saved with it. */
  startTurn(
    threadId: string,
    {text, attachments, intent}: OutgoingMessage,
  ): void {
    const session = this.threads.session(threadId);
    if (session.running) throw new Error('The agent is still working.');

    // Picking an archived thread back up brings it back.
    if (this.store.thread(threadId)?.archivedAt) {
      this.store.updateThread(threadId, {archivedAt: undefined});
      this.broadcastWorkspace();
    }

    session
      .handle({
        type: 'session.message',
        text,
        attachments,
        ...(intent ? {intent} : {}),
      })
      // Turns can run for minutes, so callers don't wait for them; progress arrives as events.
      .catch((err: Error) => console.error('Session error:', err));
  }

  runtime(projectId: string, threadId: string | null) {
    const learned = this.learnedFor(projectId);
    let writable: string[] = [];

    // Opened when the sandbox is made, not when a skill is loaded: a sandbox made again later must still reach it.
    if (learned)
      try {
        mkdirSync(learned.stateRoot, {recursive: true});
        writable = [learned.stateRoot];
      } catch {
        // Scripts can't keep state; skills still load.
      }

    const runtime = resolveRuntime(
      this.settings,
      this.store,
      this.catalog,
      this.env.sandboxes,
      projectId,
      threadId,
      this.cloud,
      writable,
    );

    return {
      ...runtime,
      memoryModel:
        runtime.memoryModel && this.memoryCalls.tracking(runtime.memoryModel),
    };
  }

  /** The project's learned skills; none while its memory is off. */
  learnedFor(projectId: string) {
    if (!this.store.project(projectId) || !memoryOn(this.store, projectId))
      return undefined;

    return this.learnedSkills.for(
      projectMemoryScopes(this.store, projectId).project,
    );
  }

  /** The project's folders, where its skills folders live. */
  mcpProject(projectId: string): McpProject | undefined {
    const project = this.store.project(projectId);

    return (
      project && {
        id: project.id,
        dirs: sandboxMounts(project.sources).map(m => m.path),
      }
    );
  }

  /** Picks up what another running copy of the app saved, e.g. a stable build beside the dev server. */
  syncFromDisk(): void {
    this.store.refresh();
    if (this.settings.refresh()) this.threads.invalidateAll();
  }

  workspace(): Workspace {
    const {store} = this;

    return {
      projects: store.projects.map(p => store.toPublicProject(p)),
      threads: store.threads
        .map(t => ({
          ...t,
          worktreeId: t.worktreeId ?? null,
          placement: t.placement ?? ('local' as const),
          status: this.threads.status(t.id),
          archivedAt: t.archivedAt ?? null,
          unread: t.unread ?? false,
          interrupted: t.interrupted ?? false,
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
      activeProjectId: store.activeProjectId,
      activeThreadId: store.activeThreadId,
      activeWorktreeId: store.draftWorktreeId,
      // A cloud-only host has nowhere else to run threads, whatever was saved.
      activePlacement: this.env.cloudOnly ? 'cloud' : store.draftPlacement,
      placements: this.placements(),
      gitJobs: this.gitQueue.list(),
    };
  }

  /** Where new threads can run on this host now. */
  placements(): ('local' | 'cloud')[] {
    const cloud = this.cloud.available ? (['cloud'] as const) : [];

    return this.env.cloudOnly ? [...cloud] : ['local', ...cloud];
  }

  /** The open session; `withEvents: false` leaves out the thread's events (see `SessionInfo.eventsOmitted`). */
  sessionInfo(withEvents = true): SessionInfo {
    const {settings, store} = this;
    const projectId = store.activeProjectId;
    const threadId = store.activeThreadId;
    const own = threadId ? store.thread(threadId) : undefined;
    const info: SessionInfo = {
      projectId,
      threadId,
      modelLabel: null,
      modelId: threadId
        ? (settings.modelFor(store.thread(threadId)?.modelId)?.id ?? null)
        : (settings.modelFor(null)?.id ?? null),
      contextWindow: null,
      threadContextLimit: null,
      // An automation's run keeps its own; the composer shows and changes those rather than the app's.
      threadPolicy: own?.policy ?? null,
      threadNetwork: own?.network ?? null,
      pricing: this.pricing(threadId),
      sandbox: null,
      error: null,
      errorSource: null,
      events: threadId && withEvents ? this.threads.events(threadId) : [],
      ...(withEvents ? {} : {eventsOmitted: true}),
      queued: threadId ? this.queue.list(threadId) : [],
    };

    if (!projectId) return info;

    try {
      const {label, contextWindow, threadContextLimit, sandbox} = this.runtime(
        projectId,
        threadId,
      );

      return {
        ...info,
        modelLabel: label,
        contextWindow,
        threadContextLimit,
        sandbox: sandbox.description,
      };
    } catch (err) {
      return {
        ...info,
        error: (err as Error).message,
        errorSource:
          err instanceof ProjectError
            ? 'project'
            : err instanceof CloudSetupError
              ? 'cloud'
              : 'settings',
      };
    }
  }

  /** The prices of the model a thread runs on, or of the default model when there's no thread yet. */
  pricing(threadId: string | null): ModelPricing | null {
    const model = this.settings.modelFor(
      threadId ? this.store.thread(threadId)?.modelId : null,
    );

    const cost =
      model &&
      this.catalog[model.providerId]?.models.find(m => m.id === model.modelId)
        ?.cost;

    return model && cost ? {modelName: model.name, ...cost} : null;
  }

  /**
   * The prices of a model by its id, e.g. "anthropic/claude-haiku-4-5": one the user added, or else straight from the
   * catalog, as the provider's small models that observational memory can run on needn't be added.
   */
  modelPricing(id: string): ModelPricing | null {
    const added = this.settings.model(id);
    const slash = id.indexOf('/');
    const providerId = added?.providerId ?? id.slice(0, slash);
    const modelId = added?.modelId ?? id.slice(slash + 1);
    const listed = this.catalog[providerId]?.models.find(m => m.id === modelId);

    return listed?.cost
      ? {modelName: added?.name ?? listed.name, ...listed.cost}
      : null;
  }

  broadcastWorkspace(): void {
    this.events.push('workspaceChanged', this.workspace());
  }

  /**
   * Pushes the open session to the windows. `withEvents: false` when only its settings changed (model, policy, a
   * project's options): the thread's whole event log needn't go to the window again and be replayed there.
   */
  broadcastSession(withEvents = true): void {
    this.events.push('sessionChanged', this.sessionInfo(withEvents));
  }

  broadcastSettings(): void {
    this.events.push('settingsChanged', this.settings.toPublic(this.catalog));
  }

  /** Opens a project, and a thread in it or a blank one, which will work in `worktreeId` (default: Local). */
  activate(
    projectId: string | null,
    threadId: string | null,
    worktreeId: string | null = null,
    placement: 'local' | 'cloud' = this.env.cloudOnly ? 'cloud' : 'local',
  ): void {
    this.store.setActive(projectId, threadId, worktreeId, placement);
    const meta = threadId ? this.store.thread(threadId) : undefined;
    // Opening the thread shows what happened, so it's no longer news; an interrupted turn says so in the transcript.
    if (threadId && (meta?.unread || meta?.interrupted))
      this.store.updateThread(threadId, {unread: false, interrupted: false});
    this.broadcastWorkspace();
    this.broadcastSession();
  }

  /** Whether the thread is open in the focused window, so the user sees its turn finish. */
  isWatching(threadId: string): boolean {
    return (
      this.store.activeThreadId === threadId &&
      (this.env.desktop?.isFocused() ?? false)
    );
  }

  /** The window came to the front: the open thread's finished turn is now seen. */
  windowFocused(): void {
    const threadId = this.store.activeThreadId;
    const meta = threadId ? this.store.thread(threadId) : undefined;
    if (!threadId || !(meta?.unread || meta?.interrupted)) return;
    this.store.updateThread(threadId, {unread: false, interrupted: false});
    this.broadcastWorkspace();
  }
}
