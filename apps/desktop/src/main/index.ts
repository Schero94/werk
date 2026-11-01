import {existsSync} from 'node:fs';
import {join} from 'node:path';

import {loadCatalog} from '@rokura/core';
import {adoptLoginShellPath, HostEvents} from '@rokura/host';
import {app, BrowserWindow} from 'electron';

import {AppContext} from './app-context';
import {DevData} from './dev-data';
import {electronEnv} from './electron-env';
import {devDataHandlers} from './ipc/dev-data-handlers';
import {fileHandlers} from './ipc/file-handlers';
import {mcpHandlers} from './ipc/mcp-handlers';
import {memoryHandlers} from './ipc/memory-handlers';
import {projectHandlers} from './ipc/project-handlers';
import {type Handlers, registerHandlers} from './ipc/register';
import {settingsHandlers} from './ipc/settings-handlers';
import {skillHandlers} from './ipc/skill-handlers';
import {terminalHandlers} from './ipc/terminal-handlers';
import {threadHandlers} from './ipc/thread-handlers';
import {usageHandlers} from './ipc/usage-handlers';
import {worktreeHandlers} from './ipc/worktree-handlers';
import {handlePreviews, registerPreviewScheme} from './preview-scheme';
import {refreshRepoIdentities} from './repo-identity';
import {SettingsStore} from './stores/settings-store';
import {WorkspaceStore} from './stores/workspace-store';
import {APP_ICON, MainWindow} from './window';

// Dev and stable builds share data by default; ROKURA_SEPARATE_DATA=1 gives the dev server instance its own.
if (
  process.env.ELECTRON_RENDERER_URL &&
  process.env.ROKURA_SEPARATE_DATA === '1'
) {
  app.setPath('userData', `${app.getPath('userData')} Dev`);
}

// The dev build can switch to a saved or fresh data folder from the DEV pill; this picks up the last choice.
const devData = new DevData();
if (DevData.enabled) devData.apply();

// A dev build is started from a terminal and already has the shell's PATH.
if (app.isPackaged) adoptLoginShellPath();
registerPreviewScheme();

const window = new MainWindow();
// The window is one subscriber to what the host pushes; a remote client would be another.
const events = new HostEvents();
events.subscribe((name, payload) => window.push(name, payload));
let ctx: AppContext | undefined;
let handlers: Handlers | undefined;

/** Builds the stores, context and handlers on the current userData folder. */
function boot(): AppContext {
  // Built on every boot: the dev build can switch the data folder between boots.
  const env = electronEnv(window);
  const settings = new SettingsStore(env);
  const store = new WorkspaceStore(settings.takeLegacyWorkspace(), env.dataDir);
  const context = new AppContext(settings, store, env, events);
  ctx = context;
  handlers = {
    ...settingsHandlers(context),
    ...projectHandlers(context),
    ...threadHandlers(context),
    ...mcpHandlers(context),
    ...skillHandlers(context),
    ...memoryHandlers(context),
    ...fileHandlers(context),
    ...usageHandlers(context),
    ...worktreeHandlers(context),
    ...terminalHandlers(context),
    ...devDataHandlers(devData, restart),
  };

  // Fresh model data arrives in the background; the bundled catalog covers the first launch and offline use.
  void loadCatalog({
    cacheFile: join(env.dataDir, 'models-catalog.json'),
  }).then(c => {
    context.catalog = c;
  });

  // Projects made before repo identity was recorded, or whose folders' remotes changed since.
  void refreshRepoIdentities(store);

  return context;
}

/** Longest the app waits on quit for the last snapshots. */
const QUIT_SNAPSHOT_MS = 5000;

async function shutdown(): Promise<void> {
  // Threads in the middle of a turn haven't been snapshotted since their files last changed.
  const busy =
    ctx?.store.threads
      .filter(t => ctx?.threads.status(t.id) !== 'idle')
      .map(t => t.id) ?? [];

  ctx?.threads.shutdown();
  if (ctx)
    await Promise.race([
      ctx.snapshots.flush(busy),
      new Promise(resolve => setTimeout(resolve, QUIT_SNAPSHOT_MS)),
    ]);
  ctx?.terminals.shutdown();
  await ctx?.mcp.close();
}

/** Dev build: stops everything, rebuilds it on the newly chosen data folder and reloads the page. */
async function restart(): Promise<void> {
  await shutdown();
  devData.apply();
  boot();
  // After the reply has gone back, so the renderer's call resolves before the page goes away.
  setTimeout(() => window.browserWindow?.webContents.reload(), 50);
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && existsSync(APP_ICON))
    app.dock?.setIcon(APP_ICON);
  boot();
  handlePreviews(threadId =>
    (ctx as AppContext).store.attachmentsDir(threadId),
  );

  window.onFocus = () => ctx?.windowFocused();
  registerHandlers(() => handlers as Handlers, window.isTrustedSender);
  window.open();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) window.open();
  });
});

let quitReady = false;
let quitting = false;

/** Longest a quit may take in all; past it the app exits anyway rather than linger as an invisible process. */
const QUIT_HARD_MS = QUIT_SNAPSHOT_MS + 3000;

app.on('before-quit', event => {
  if (quitReady) return;
  // Hold the quit until the last snapshots are written, then quit for real.
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  // MCP servers and terminals have no deadline of their own; a hung one mustn't keep the app alive.
  setTimeout(() => app.exit(0), QUIT_HARD_MS).unref();
  void shutdown().finally(() => {
    quitReady = true;
    app.quit();
  });
});

// `electron-vite dev` restarts the app by SIGTERM on every main-process rebuild. Quit explicitly, and exit outright
// if the app isn't ready yet, when app.quit() would be dropped and the old instance would linger.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => (app.isReady() ? app.quit() : app.exit(0)));
}

// A dev instance whose dev server died is reparented to launchd; nothing would ever stop it.
if (process.env.ELECTRON_RENDERER_URL) {
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) app.quit();
  }, 2000).unref();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
