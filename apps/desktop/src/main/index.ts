import {existsSync, renameSync} from 'node:fs';
import {join} from 'node:path';

import {
  adoptLoginShellPath,
  lockDataDir,
  tryLockDataDir,
  type AppHandlers,
  createHost,
  type DataLock,
  Dispatcher,
  type Handlers,
  type Host,
  HostEvents,
} from '@n8n-loop/host';
import type {Pushes} from '@n8n-loop/protocol/host-api/ipc';
import {app, BrowserWindow, dialog} from 'electron';

import {AppBrowser} from './browser';
import {DataInUseError, DevData} from './dev-data';
import {electronEnv} from './electron-env';
import {EventBatcher} from './event-batcher';
import {AppFind} from './find';
import {browserHandlers} from './ipc/browser-handlers';
import {devDataHandlers} from './ipc/dev-data-handlers';
import {findHandlers} from './ipc/find-handlers';
import {ipcAdapter} from './ipc/register';
import {terminalHandlers} from './ipc/terminal-handlers';
import {handlePreviews, registerPreviewScheme} from './preview-scheme';
import {finishAfterLoopProbe, mark} from './startup-trace';
import {Tabs} from './tabs';
import {Terminals} from './terminals';
import {Updater} from './updater';
import {APP_ICON, MainWindow} from './window';

mark('main-loaded');

// The data folder is "n8n Loop"; the one from when the app was called Rokura moves there once, so threads and
// settings carry over. If the move fails (say the folder is in use), the old folder keeps being used.
// An explicit --user-data-dir (tests, scripts/e2e-update.mjs) wins, so a test copy never touches real data.
/** The old folder, when it's still there next to the new one: it was never moved, so the host takes in its memory. */
let leftBehind: string | undefined;

if (!app.commandLine.hasSwitch('user-data-dir')) {
  const appData = app.getPath('appData');
  const dataDir = join(appData, 'n8n Loop');
  const legacyDir = join(appData, 'Rokura');
  let dir = dataDir;

  if (!existsSync(dataDir) && existsSync(legacyDir)) {
    try {
      renameSync(legacyDir, dataDir);
    } catch {
      dir = legacyDir;
    }
  }

  app.setPath('userData', dir);
  if (dir === dataDir && existsSync(legacyDir)) leftBehind = legacyDir;
}

// The dev build has its own data folder ("n8n Loop Dev"), or the saved or fresh one last picked from the DEV pill; the
// stable app's folder only after a manual takeover from there. A test's --user-data-dir is used as given.
const devData = new DevData(
  app.commandLine.hasSwitch('user-data-dir')
    ? app.getPath('userData')
    : `${app.getPath('userData')} Dev`,
);

if (DevData.enabled) devData.apply();

// A dev build is started from a terminal and already has the shell's PATH.
// Never blocks startup: the shell answers in the background, and the last launch's PATH is used meanwhile.
if (app.isPackaged)
  adoptLoginShellPath(
    process.env,
    join(app.getPath('userData'), 'shell-path.txt'),
  );
registerPreviewScheme();

const window = new MainWindow();
// Lives as long as the app, across the dev build's host rebuilds, so the page and its sign-ins stay put.
const browser = new AppBrowser(window);
// Find in page (Cmd+F), over the window or a browser tab; lives as long as the browser does.
const find = new AppFind(window, browser);
// The window is one subscriber to what the host pushes; a remote client would be another.
const events = new HostEvents();
let host: Host | undefined;
const batcher = new EventBatcher(
  batch => window.pushEvents(batch),
  () => host?.context.store.activeThreadId,
);

events.subscribe((name, payload) => {
  if (name === 'event') batcher.push(payload as Pushes['event']);
  // A shell's output has no order to keep with session events, so it doesn't cut their frame short.
  else if (name === 'terminalData') window.push(name, payload);
  else {
    // Keeps pushes in the order they happened.
    batcher.flush();
    window.push(name, payload);
  }
});

// Lives as long as the app; installing an update quits it the same way a normal quit does.
const updater = new Updater(
  state => events.push('updateChanged', state),
  async () => {
    quitting = true;
    await shutdown();
    quitReady = true;
  },
);

let terminals: Terminals | undefined;
let appHandlers: AppHandlers | undefined;

/**
 * Builds the host on the current userData folder, then what only the desktop has: terminal tabs and their shells, and
 * the dev build's data-folder switch.
 */
function boot(): Host {
  // Built on every boot: the dev build can switch the data folder between boots.
  const built = createHost({
    env: {
      ...electronEnv(window, browser.control),
      ...(leftBehind && {legacyDataDirs: [leftBehind]}),
    },
    events,
  });

  const shells = new Terminals({
    onData: (id, data, end) => events.push('terminalData', {id, data, end}),
    onExit: (id, exitCode) => {
      events.push('terminalExit', {id, exitCode});
      tabs.terminalExited(id);
    },
  });

  const tabs = new Tabs(shells, t => events.push('tabsChanged', t));
  built.context.places = tabs;
  host = built;
  terminals = shells;
  // Connect MCP servers ahead of the first message, once the window has had its first calls answered.
  setTimeout(() => {
    if (host === built) void built.context.mcp.start().catch(() => {});
  }, 1_000);

  appHandlers = {
    ...terminalHandlers(built.context, tabs, shells),
    ...browserHandlers(browser),
    ...findHandlers(find),
    ...devDataHandlers(devData, restart),
    ...updater.handlers(),
  };

  return built;
}

/** Longest the app waits on quit for the last snapshots. */
const QUIT_SNAPSHOT_MS = 5000;

async function shutdown(): Promise<void> {
  terminals?.shutdown();

  if (quitting) {
    find.dispose();
    browser.dispose();
  }

  await host?.dispose(QUIT_SNAPSHOT_MS);
}

/** The data folder this copy of the app holds; no other copy may use it meanwhile. */
let dataLock: DataLock | undefined;

/** Dev build: stops everything, rebuilds it on the newly chosen data folder and reloads the page. */
async function restart(): Promise<void> {
  const target = devData.target();
  const next = target === dataLock?.dir ? dataLock : tryLockDataDir(target);
  if (!('release' in next)) throw new DataInUseError();
  await shutdown();
  if (next !== dataLock) dataLock?.release();
  dataLock = next;
  devData.apply();
  boot();
  // After the reply has gone back, so the renderer's call resolves before the page goes away.
  setTimeout(() => window.browserWindow?.webContents.reload(), 50);
}

/**
 * Takes the data folder, or tells the user another copy of the app has it and quits. A dev build that just restarted
 * waits a moment for the copy it replaces to finish quitting.
 */
async function holdDataFolder(): Promise<boolean> {
  const dir = app.getPath('userData');
  const got = await lockDataDir(dir, DevData.enabled ? 10_000 : 2_000);

  if ('release' in got) {
    dataLock = got;

    return true;
  }

  dialog.showMessageBoxSync({
    type: 'warning',
    message: 'n8n Loop is already open.',
    detail: `Another copy of the app (process ${got.heldBy}) is using ${dir}. Quit it first, or use that one.`,
  });

  app.exit(0);

  return false;
}

app.whenReady().then(async () => {
  mark('electron-ready');
  if (!(await holdDataFolder())) return;
  if (process.platform === 'darwin' && existsSync(APP_ICON))
    app.dock?.setIcon(APP_ICON);
  // The window first, so Chromium loads and parses the renderer while the host reads its files. The host is built in
  // the same tick, before any IPC call from the page can arrive.
  window.open();
  mark('window-created');
  boot();
  mark('host-built');
  handlePreviews(threadId =>
    (host as Host).context.store.attachmentsDir(threadId),
  );

  window.onFocus = () => host?.context.windowFocused();
  // Read on every call: the dev build rebuilds the host when it switches data folder.
  const dispatcher = new Dispatcher(
    () => ({...host?.handlers, ...appHandlers}) as Handlers,
  );

  // The find bar's page may only drive find; the window's may make every call.
  ipcAdapter(
    dispatcher,
    (e, name) => window.isTrustedSender(e) || find.isBarCall(e, name),
  );

  const contents = window.browserWindow?.webContents;
  contents?.once('did-finish-load', () => mark('page-loaded'));
  // The renderer's first paint; after it the user sees the app.
  window.browserWindow?.once('ready-to-show', () => mark('first-paint'));
  // Main-process time spent answering the renderer's first calls (thread, usage) shows up as stalls here.
  finishAfterLoopProbe(6000);
  updater.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) window.open();
  });
});

let quitReady = false;
let quitting = false;

/** Longest a quit may take in all; past it the app exits anyway rather than linger as an invisible process. */
const QUIT_HARD_MS = QUIT_SNAPSHOT_MS + 3000;

/** Asks before quitting stops commands the agent left running in the background; false when the user stays. */
function confirmStopJobs(): boolean {
  const running = host?.context.threads.runningJobs() ?? 0;
  if (!running) return true;
  const options = {
    type: 'question' as const,
    buttons: ['Quit and stop them', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message:
      running === 1
        ? 'A command is still running.'
        : `${running} commands are still running.`,
    detail:
      'Quitting stops them. The agent is told they ended when you open the thread again.',
  };

  const win = window.browserWindow;

  return (
    (win
      ? dialog.showMessageBoxSync(win, options)
      : dialog.showMessageBoxSync(options)) === 0
  );
}

app.on('before-quit', event => {
  if (quitReady) return;
  // Hold the quit until the last snapshots are written, then quit for real.
  event.preventDefault();
  if (quitting) return;
  if (!confirmStopJobs()) return;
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

// The lock file also goes when the process exits; a copy killed outright leaves it, and the next one takes it over.
app.on('will-quit', () => dataLock?.release());

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
