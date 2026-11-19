import {join} from 'node:path';

import {loadCatalog} from '@n8n-loop/core';

import {AppContext} from './app-context';
import {Dispatcher, type Handlers} from './dispatcher';
import type {HostEnv} from './env';
import {HostEvents} from './events';
import {factoryOf} from './factory';
import {agentSessionsHandlers} from './handlers/agent-sessions-handlers';
import {automationHandlers} from './handlers/automation-handlers';
import {bundleHandlers} from './handlers/bundle-handlers';
import {checksHandlers} from './handlers/checks-handlers';
import {cloudHandlers} from './handlers/cloud-handlers';
import {commitMessageHandlers} from './handlers/commit-message-handlers';
import {factoryHandlers} from './handlers/factory-handlers';
import {fileHandlers} from './handlers/file-handlers';
import {importHandlers} from './handlers/import-handlers';
import {mcpHandlers} from './handlers/mcp-handlers';
import {memoryHandlers} from './handlers/memory-handlers';
import {portsHandlers} from './handlers/ports-handlers';
import {projectHandlers} from './handlers/project-handlers';
import {settingsHandlers} from './handlers/settings-handlers';
import {skillHandlers} from './handlers/skill-handlers';
import {threadHandlers} from './handlers/thread-handlers';
import {usageHandlers} from './handlers/usage-handlers';
import {worktreeHandlers} from './handlers/worktree-handlers';
import {refreshRepoIdentities} from './repo-identity';
import {reviewHandlers} from './review';
import {SettingsStore} from './stores/settings-store';
import {WorkspaceStore} from './stores/workspace-store';

function hostHandlers(ctx: AppContext) {
  const threads = threadHandlers(ctx);

  return {
    ...settingsHandlers(ctx),
    ...projectHandlers(ctx),
    ...threads,
    ...reviewHandlers(ctx, threads.getFileDiffs),
    ...bundleHandlers(ctx),
    ...mcpHandlers(ctx),
    ...skillHandlers(ctx),
    ...importHandlers(ctx),
    ...memoryHandlers(ctx),
    ...fileHandlers(ctx),
    ...usageHandlers(ctx),
    ...worktreeHandlers(ctx),
    ...cloudHandlers(ctx),
    ...automationHandlers(ctx),
    ...factoryHandlers(ctx),
    ...checksHandlers(ctx),
    ...portsHandlers(ctx),
    ...agentSessionsHandlers(ctx),
    ...commitMessageHandlers(ctx),
  };
}

/** The calls the host serves itself. */
export type HostHandlers = ReturnType<typeof hostHandlers>;

/** Calls only the app running the host can serve (terminals on desktop, its dev-data switch). */
export type AppHandlers = Omit<Handlers, keyof HostHandlers>;

export interface HostOptions {
  /** Where the host runs: its data folder, secrets, sandboxes, and the desktop when there is one. */
  env: HostEnv;
  /** Pushes to every connected client. A new one is made when absent; pass one to keep subscribers across rebuilds. */
  events?: HostEvents;
  /** Load the models.dev catalog in the background (default true; tests turn it off to stay offline). */
  loadCatalog?: boolean;
}

export interface Host {
  readonly context: AppContext;
  readonly events: HostEvents;
  readonly handlers: HostHandlers;
  /**
   * Serves the full contract once the app adds the calls only it can serve. `app` is read on every call, like the
   * handler table, so the app can rebuild its own parts.
   */
  dispatcher(app: () => AppHandlers): Dispatcher;
  /** Stops threads, writes the last snapshots (waiting at most `snapshotMs`) and closes MCP servers. */
  dispose(snapshotMs?: number): Promise<void>;
}

/** Longest dispose waits on the last snapshots by default. */
const DISPOSE_SNAPSHOT_MS = 5000;

/**
 * Builds a host on `env`: stores, live threads, and handlers for every portable call of the host API. It needs nothing
 * from Electron, so the desktop app, a test or a later headless server can run it.
 */
export function createHost({
  env,
  events = new HostEvents(),
  loadCatalog: fetchCatalog = true,
}: HostOptions): Host {
  const settings = new SettingsStore(env);
  const store = new WorkspaceStore(settings.takeLegacyWorkspace(), env.dataDir);
  const context = new AppContext(settings, store, env, events);
  const handlers = hostHandlers(context);

  // Fresh model data arrives in the background; the bundled catalog covers the first launch and offline use.
  if (fetchCatalog)
    void loadCatalog({
      cacheFile: join(env.dataDir, 'models-catalog.json'),
    }).then(c => {
      context.catalog = c;
    });

  // Projects made before repo identity was recorded, or whose folders' remotes changed since.
  void refreshRepoIdentities(store);

  return {
    context,
    events,
    handlers,
    dispatcher: app =>
      new Dispatcher(() => ({...handlers, ...app()}) as Handlers),
    async dispose(snapshotMs = DISPOSE_SNAPSHOT_MS) {
      // Threads in the middle of a turn haven't been snapshotted since their files last changed.
      const busy = store.threads
        .filter(t => context.threads.status(t.id) !== 'idle')
        .map(t => t.id);

      context.automations.stop();
      context.fileWatch.stop();
      factoryOf(context).stopWatching();
      context.threads.shutdown();
      await Promise.race([
        context.snapshots.flush(busy),
        new Promise(resolve => setTimeout(resolve, snapshotMs).unref()),
      ]);

      await context.mcp.close();
    },
  };
}
