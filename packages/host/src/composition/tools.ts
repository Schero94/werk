import {
  agentTools,
  appTools,
  askUserTools,
  memoryTools,
  mergeProviders,
  runScriptTool,
  skillsForSession,
  type SubagentModelRequest,
  type ToolProvider,
} from '@n8n-loop/core';
import {mcpAppTool} from '@n8n-loop/mcp';

import type {AppContext} from '../app-context';
import {boardToolProvider} from '../board/board-tool';
import {botGuidance} from '../bots/bot-guidance';
import {botHandoffTools} from '../bots/bot-handoff';
import {botSettingsTools} from '../bots/bot-settings-tool';
import {browserTools} from '../browser';
import {codeGuideTools} from '../canvas/code-guide';
import {pageTools} from '../canvas/page';
import {viewTools} from '../canvas/view-tools';
import {sandboxBrowser} from '../cloud/sandbox-browser';
import {isPgStorage} from '../data/pg/pg-storage';
import {memoryOn, projectMemoryScopes} from '../memory/long-term-memory';
import {MEMORY_SQL_GUIDANCE, memorySqlTool} from '../memory/memory-sql-tool';
import {searchThreads} from '../memory/thread-search';
import {resolveRequestedSubagentModel, resolveSubagentModel} from '../runtime';
import type {ThreadRegistry} from '../threads/thread-registry';
import {threadStarterHost} from '../threads/thread-starter';
import {threadWorktreeHost} from '../worktrees/thread-move';
import {threadProjectHost} from '../worktrees/thread-project';
import {usableApps} from './bots';

type ExtraTools = ConstructorParameters<typeof ThreadRegistry>[0]['extraTools'];

/**
 * The tools a thread's session gets beyond the core ones: skills, MCP servers, memory, subagents, pages, the browser
 * and the app's own (settings, worktrees, other threads).
 */
export function sessionTools(ctx: AppContext): ExtraTools {
  const {store, settings, env} = ctx;

  return async (projectId, threadId, sessionSandbox, opts) => {
    // An agent review reads, runs and reports findings; it has nobody to ask and nothing to show, and keeps no memory.
    const reviewer = !!store.thread(threadId)?.reviewOf;

    const project = ctx.mcpProject(projectId, threadId) ?? {
      id: projectId,
      dirs: [],
    };

    // Every session is rebuilt, so they pick up the changed tools with their next message. MCP servers are shared by
    // every project.
    const onChanged = () => ctx.threads.invalidateAll();

    const [skills, mcp, memory] = await Promise.all([
      skillsForSession(
        project.dirs,
        undefined,
        env.appSkillsDir,
        // A reviewer may read skills but not write learned ones.
        ((learned = reviewer ? undefined : ctx.learnedFor(projectId)) =>
          learned && {store: learned, threadId})(),
        ctx.isCloudThread(threadId) ? sessionSandbox : undefined,
        {
          onUsed: scope =>
            ctx.telemetry.track('skill_used', {
              kind:
                scope === 'app'
                  ? 'built-in'
                  : scope === 'learned'
                    ? 'learned'
                    : 'project',
            }),
          onChanged: action =>
            ctx.telemetry.track(
              action === 'create' ? 'skill_created' : 'skill_updated',
              {source: 'agent'},
            ),
        },
      ),
      // A bot's conversation gets only the apps it was given.
      ctx.mcp.forSession(
        store.thread(threadId)?.mcpServers,
        opts?.noWait ? 0 : undefined,
      ),
      memoryOn(store, projectId) && !reviewer
        ? memoryTools({
            store: ctx.memory,
            threadId,
            askFirst: () => settings.memoryAskFirst,
            searchThreads: query =>
              searchThreads(ctx.storage, store, threadId, query),
            ...projectMemoryScopes(store, projectId),
          })
        : undefined,
    ]);

    // Subagents run on the model and effort picked for them, else the thread's, and save their progress with the
    // thread so they can be resumed.
    const runtime = ctx.runtime(projectId, threadId);
    const {model, modelName, providerOptions, modelHarness} =
      resolveSubagentModel(settings, store.thread(threadId)) ?? runtime;

    // One sandbox per thread: subagents and pages see the folders the session sees, including after it
    // moves to a worktree mid-turn.
    const sandbox = sessionSandbox ?? runtime.sandbox;

    // When the agent asks for one subagent on another model, effort or context limit, the rest stays the thread's.
    const chooseModel = (request: SubagentModelRequest) => {
      const thread = store.thread(threadId);
      if (!thread) throw new Error('This thread is gone.');

      return resolveRequestedSubagentModel(settings, thread, request);
    };

    const hasCustomSubagentModel = Boolean(
      resolveSubagentModel(settings, store.thread(threadId)),
    );

    const onSubagentSpawn = ({customModel}: {customModel: boolean}) =>
      ctx.telemetry.track('subagent_spawned', {
        custom_model: customModel || hasCustomSubagentModel,
      });

    const subagents = agentTools({
      model,
      modelName,
      providerOptions,
      modelHarness,
      chooseModel,
      sandbox,
      services: reviewer ? [] : (mcp.deferred ?? []),
      // A reviewer's subagents read, like it.
      fullAgents: !reviewer && settings.subagentAccess === 'thread',
      maxSteps: settings.subagentMaxSteps,
      timeoutMs: settings.subagentTimeoutMinutes * 60_000,
      maxConcurrent: settings.subagentMaxConcurrent,
      store: store.agentStore(threadId),
      parentId: threadId,
      onSpawn: onSubagentSpawn,
    });

    const review = reviewer && ctx.agentReviews.tools(threadId);
    if (review) return mergeProviders(subagents, skills, review);

    const isBot = Boolean(ctx.bots.ofThread(threadId));
    const boardOn = settings.featureFlag('board');
    const scriptModeOn = settings.featureFlag('scriptMode');
    const boardTool = boardOn ? boardToolProvider(ctx, threadId) : undefined;
    const liveMcpNamespaces = () => mcp.liveDeferred?.() ?? mcp.deferred ?? [];
    const scriptProvider: ToolProvider | undefined = scriptModeOn
      ? {
          omitBuiltins: true,
          tools: {
            run_script: runScriptTool({
              namespaces: mcp.deferred ?? [],
              liveNamespaces: liveMcpNamespaces,
            }),
          },
          sections: [
            {
              slot: 'mcp',
              title: 'Script mode',
              body: 'Use `run_script` for all file reads, listings, searches, edits, image viewing (`fs.readImage`), shell commands, and multi-step MCP calls: run the whole workflow in one JS program (`fs.list`, `fs.read`, `fs.readImage`, `fs.search`, `fs.edit`, `fs.multiEdit`, `fs.write`, `sh`, and `call`/`ns.tool`) using `Promise.all` for independent calls. Never return whole file contents or raw API pages from `run_script`; keep raw data in `state`, extract only the relevant snippets/counts, and perform edits and verification inside the script.',
            },
          ],
        }
      : undefined;

    const botSettings = botSettingsTools({
      self: () => ctx.bots.ofThread(threadId),
      bots: () => ctx.bots.all(),
      events: id => ctx.threads.cachedEvents(id),
      save: (id, input) => ctx.bots.save(id, input),
      apps: () => usableApps(ctx),
      knownModel: id => !!settings.model(id),
      rebuild: id => ctx.threads.invalidate(id),
      boardEnabled: boardOn,
      // Bots' own places aren't projects a trigger can watch.
      projects: () =>
        store.projects
          .filter(p => !ctx.bots.ofProject(p.id))
          .map(({id, name}) => ({id, name})),
    });

    return mergeProviders(
      agentTools({
        model,
        modelName,
        providerOptions,
        modelHarness,
        chooseModel,
        sandbox,
        // The MCP servers this thread has (including any that connect mid-turn); read-only subagents get their read-only tools, full ones all of them.
        services: () => mcp.liveDeferred?.() ?? mcp.deferred ?? [],
        // A change rebuilds the session, so it applies from the thread's next message.
        fullAgents: settings.subagentAccess === 'thread',
        scriptMode: scriptModeOn,
        maxSteps: settings.subagentMaxSteps,
        timeoutMs: settings.subagentTimeoutMinutes * 60_000,
        maxConcurrent: settings.subagentMaxConcurrent,
        store: store.agentStore(threadId),
        parentId: threadId,
        onSpawn: onSubagentSpawn,
      }),
      skills,
      mcp,
      ...(scriptProvider ? [scriptProvider] : []),
      askUserTools(),
      botGuidance(
        () => ctx.bots.ofThread(threadId),
        undefined,
        id => store.projects.find(p => p.id === id)?.name,
        () => {
          const self = ctx.bots.ofThread(threadId);
          if (!self) return [];

          return ctx.queue
            .allBotQueues()
            .filter(q => {
              const t = store.thread(q.threadId);

              return (
                t && !t.archivedAt && (!t.privateTo || t.privateTo === self.id)
              );
            })
            .map(q => ({
              threadId: q.threadId,
              threadTitle: store.thread(q.threadId)?.title ?? q.threadId,
              paused: q.paused,
              ...(q.reason ? {reason: q.reason} : {}),
              messages: q.messages,
            }));
        },
        boardOn,
      ),
      // Only a bot's conversation gets it, from the start: the bots it can ask are looked up as it runs.
      botHandoffTools({
        self: () => ctx.bots.ofThread(threadId),
        bots: () => ctx.bots.all(),
        events: id => ctx.threads.cachedEvents(id),
        queued: id => ctx.queue.list(id).filter(m => !m.steering),
        send: (id, message) => ctx.bots.deliver(id, message),
      }),
      // A bot gets loop_bots (and loop_board when the board flag is on) directly; regular threads get them deferred in the loop namespace via appTools below.
      ...(isBot ? [botSettings, ...(boardTool ? [boardTool] : [])] : []),
      ctx.userEdits.guidance(threadId),
      displayTools({
        guide: codeGuideTools({
          threadDir: store.attachmentsDir(threadId),
          deferred: true,
          onShown: () =>
            ctx.telemetry.track('artifact_shown', {
              kind: 'code_guide',
              source: 'agent',
            }),
        }),
        view: viewTools({
          deferred: !ctx.bots.ofThread(threadId),
          onShown: () =>
            ctx.telemetry.track('artifact_shown', {
              kind: 'view',
              source: 'agent',
            }),
        }),
        page: pageTools({
          threadId,
          threadDir: store.attachmentsDir(threadId),
          sandbox,
          designDir: project.dirs[0],
          projectKey: project.id,
          choices: ctx.themeChoices,
          inspect: env.desktop?.inspectPage,
          blobs: ctx.storage.blobs,
          deferred: true,
          onShown: kind =>
            ctx.telemetry.track('artifact_shown', {
              kind,
              source: 'agent',
            }),
        }),
        directView: Boolean(ctx.bots.ofThread(threadId)),
      }),
      ...(env.desktop?.browser
        ? [
            browserTools({
              browser: env.desktop.browser.forThread(threadId),
              threadDir: store.attachmentsDir(threadId),
              onOpen: () =>
                ctx.telemetry.track('browser_opened', {source: 'agent'}),
            }),
          ]
        : ctx.isCloudThread(threadId)
          ? [
              browserTools({
                browser: sandboxBrowser(sandbox, threadId),
                threadDir: store.attachmentsDir(threadId),
                onOpen: () =>
                  ctx.telemetry.track('browser_opened', {source: 'agent'}),
              }),
            ]
          : []),
      appTools({
        mcp: mcpAppTool({service: ctx.mcp, onChanged}),
        settings: {host: ctx.settingsHost, threadId},
        worktree: threadWorktreeHost(ctx, threadId),
        // Offering a project change waits on a card, which nobody answers while a bot works through a routine; and a
        // bot's conversation stays in its own place.
        ...(!ctx.bots.ofThread(threadId) && {
          project: threadProjectHost(ctx, threadId),
        }),
        threads: threadStarterHost(ctx, threadId),
        ...(!isBot && {
          bots: botSettings.tools.loop_bots,
          ...(boardTool && {board: boardTool.tools.loop_board}),
        }),
        // A bot hands long work to a thread, which reports back to it; it starts without a card, since a routine may
        // run while nobody watches, and the thread asks the user itself before anything risky.
        ...(ctx.bots.ofThread(threadId) && {threadsReportBack: true}),
        // Read on each call, so a change applies at once.
        autoApprove: {
          worktree: () =>
            settings.autoWorktrees || Boolean(ctx.bots.ofThread(threadId)),
          threads: () =>
            settings.autoThreads || Boolean(ctx.bots.ofThread(threadId)),
        },
      }),
      ...(memory ? [memory] : []),
      ...(memory && isPgStorage(ctx.storage)
        ? [
            {
              tools: {
                query_memory: memorySqlTool({
                  sql: ctx.storage.sql,
                  accountId: ctx.storage.accountId,
                  onQuery: stats => {
                    if (!stats.ok) {
                      console.warn(
                        `[memory-sql] error (${Math.round(stats.elapsedMs)}ms): ${stats.error}`,
                      );
                    } else if (stats.elapsedMs > 500) {
                      console.info(
                        `[memory-sql] slow query (${Math.round(stats.elapsedMs)}ms, ${stats.rows} rows)`,
                      );
                    }
                  },
                }),
              },
              sections: [
                {
                  slot: 'memory' as const,
                  title: 'Querying org memory',
                  body: MEMORY_SQL_GUIDANCE,
                },
              ],
            },
          ]
        : []),
    );
  };
}

/** The tool-catalog namespace holding rich display artifacts (pages, code guides, and non-bot views). */
export const DISPLAY_NAMESPACE = 'display';

/**
 * Bundles the display tools into the deferred `display` namespace so their large schemas stay out of every turn.
 * On bot threads (`directView: true`), `show_view` stays direct because bots render scannable answers with it on
 * almost every reply.
 */
export function displayTools({
  guide,
  view,
  page,
  directView,
}: {
  guide: ToolProvider;
  view: ToolProvider;
  page: ToolProvider;
  directView: boolean;
}): ToolProvider {
  const deferredTools = {
    ...guide.tools,
    ...(directView ? {} : view.tools),
    ...page.tools,
  };

  return {
    tools: directView ? {...view.tools} : {},
    deferred: [
      {
        name: DISPLAY_NAMESPACE,
        summary: directView
          ? 'Rich display artifacts shown in the chat: interactive HTML pages and prototypes (show_page) and guided code walkthroughs (show_code_guide)'
          : 'Rich display artifacts shown in the chat: native info cards (show_view), interactive HTML pages and prototypes (show_page), and guided code walkthroughs (show_code_guide)',
        tools: deferredTools,
      },
    ],
    sections: [
      ...(guide.sections ?? []),
      ...(view.sections ?? []),
      ...(page.sections ?? []),
    ],
  };
}
