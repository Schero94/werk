import {cpSync, existsSync, mkdirSync, renameSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

import {
  adoptLoginShellPath,
  lockDataDir,
  tryLockDataDir,
  type AppHandlers,
  createHost,
  databaseInUse,
  type DataLock,
  dataState,
  Dispatcher,
  type Handlers,
  type Host,
  HostEvents,
  openStorage,
  type Place,
  stagedDir,
  type TerminalHandlers,
  subscribeBatched,
  threadAttachmentsDir,
} from '@n8n-loop/host';
import {app, BrowserWindow, dialog, ipcMain} from 'electron';

import {
  HOST_PORT_REQUEST,
  type MainCall,
  MOVING_DATA_ARG,
  SERVER_ARG,
} from '../shared/main-calls';
import {AccountManager, type StoredAccountSession} from './account';
import {AppBrowser} from './browser';
import {DataInUseError, DevData} from './dev-data';
import {
  desktopShell,
  electronEnv,
  electronImages,
  hostBasics,
} from './electron-env';
import {AppFind} from './find';
import {accountHandlers} from './ipc/account-handlers';
import {browserHandlers} from './ipc/browser-handlers';
import {devDataHandlers} from './ipc/dev-data-handlers';
import {findHandlers} from './ipc/find-handlers';
import {ipcAdapter} from './ipc/register';
import {terminalHandlers} from './ipc/terminal-handlers';
import {handlePreviews, registerPreviewScheme} from './preview-scheme';
import {RemoteAccountBridge} from './remote-account-bridge';
import {serverFlag} from './server-flag';
import {ServerProcess} from './server-process';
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

// The dev build keeps its own user-wide folder (`~/.n8n-loop-dev`: mcp.json, the sign-in file, themes), so adding or
// changing MCP servers in dev never touches the stable app's `~/.n8n-loop/mcp.json`. It starts with no servers; the
// first launch copies only the themes. An explicit N8N_LOOP_HOME (tests, loopctl) wins.
if (DevData.enabled && !process.env.N8N_LOOP_HOME && !process.env.ROKURA_HOME) {
  const devHome = join(homedir(), '.n8n-loop-dev');

  if (!existsSync(devHome)) {
    mkdirSync(devHome, {recursive: true});
    const themes = join(homedir(), '.n8n-loop', 'themes');
    if (existsSync(themes))
      cpSync(themes, join(devHome, 'themes'), {recursive: true});
  }

  process.env.N8N_LOOP_HOME = devHome;
}

// A dev build is started from a terminal and already has the shell's PATH.
// Never blocks startup: the shell answers in the background, and the last launch's PATH is used meanwhile.
if (app.isPackaged)
  adoptLoginShellPath(
    process.env,
    join(app.getPath('userData'), 'shell-path.txt'),
  );
registerPreviewScheme();

/**
 * The host runs in the local server process with its data in the database this launch (feature flag `server`), or in
 * main on files as it always has. Decided once per launch: the dev build's data-folder switch keeps the mode it started
 * with.
 */
const useServer = serverFlag(app.getPath('userData'));

/**
 * With the host in main, data is always files: if the database was on last time, its data is copied back first. Only
 * then does main load PGlite, and only once.
 */
async function filesBack(): Promise<void> {
  const dir = app.getPath('userData');
  if (!databaseInUse(dir)) return;
  const opened = await openStorage(dir, false);
  if (opened.copied)
    console.error(
      `Copied data ${opened.copied.direction} in ${Math.round(opened.copied.ms)} ms`,
    );
}

/** The server's first start on a folder of files copies them all into its database, which can take seconds. */
function movingData(): boolean {
  const dir = app.getPath('userData');

  return (
    existsSync(join(dir, 'workspace.json')) && dataState(dir) !== 'database'
  );
}

const window = new MainWindow(
  useServer ? [SERVER_ARG, ...(movingData() ? [MOVING_DATA_ARG] : [])] : [],
);

// Lives as long as the app, across the dev build's host rebuilds, so the page and its sign-ins stay put.
const browser = new AppBrowser(window);
// Find in page (Cmd+F), over the window or a browser tab; lives as long as the browser does.
const find = new AppFind(window, browser);
// The window is one subscriber to what the host pushes; a remote client would be another.
const events = new HostEvents();
let host: Host | undefined;

subscribeBatched(
  events,
  {
    events: batch => window.pushEvents(batch),
    push: (name, payload) => window.push(name, payload),
  },
  () => host?.context.store.activeThreadId,
);

// Lives as long as the app; installing an update quits it the same way a normal quit does.
const updater = new Updater(
  state => events.push('updateChanged', state),
  async () => {
    quitting = true;
    // Always let `autoUpdater.quitAndInstall()` exit even if `shutdown()` hits the install timeout.
    quitReady = true;
    await shutdown();
  },
);

// Optional cloud account manager; inert when signed out (the default for all existing users).
const account = new AccountManager(
  () => app.getPath('userData'),
  status => events.push('accountChanged', status),
);

/** Active bridge to the remote cloud server when the user is signed in; undefined when signed out (local mode). */
let remoteAccount: RemoteAccountBridge | undefined;

let terminals: Terminals | undefined;
let tabs: Tabs | undefined;
/** What main serves: what only the desktop can, and this computer's terminal tabs (the host has the cloud's). */
type MainHandlers = AppHandlers & TerminalHandlers;
let appHandlers: MainHandlers | undefined;

/** The local server, with the `server` flag on; it asks main for what needs Electron. */
const server = useServer
  ? new ServerProcess(
      {
        shell: desktopShell(window, browser.control, threadId =>
          server?.push('notificationClicked', threadId),
        ),
        images: electronImages,
        closePlace: place => tabs?.closePlace(place as Place),
        closeProject: projectId => tabs?.closeProject(projectId),
      },
      // A replacement after a crash: the page reloads and reads everything again from what the server saved.
      () => window.browserWindow?.webContents.reload(),
    )
  : undefined;

// Every call main serves itself is on the preload's list of calls it sends to main, and the other way round.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const mainCallsMatch: Same<keyof MainHandlers, MainCall> = true;
void mainCallsMatch;

/** A checkout's folder, as terminal tabs open in it. */
interface Folder {
  name: string;
  path: string;
}

/**
 * Builds what only the desktop has: terminal tabs and their shells, the browser, find, the dev build's data-folder
 * switch and the updater. `folders` looks up a checkout's folders in the host, wherever it runs.
 */
function bootApp(folders: (place: Place) => Promise<Folder[]>): void {
  const shells = new Terminals({
    onData: (id, data, end) => events.push('terminalData', {id, data, end}),
    onExit: (id, exitCode) => {
      events.push('terminalExit', {id, exitCode});
      placeTabs.terminalExited(id);
    },
  });

  const placeTabs = new Tabs(shells, t => events.push('tabsChanged', t));
  terminals = shells;
  tabs = placeTabs;

  appHandlers = {
    ...terminalHandlers(folders, placeTabs, shells, () => host?.handlers),
    ...browserHandlers(browser),
    ...findHandlers(find),
    ...devDataHandlers(devData, restart),
    ...updater.handlers(),
    ...accountHandlers(account, {
      beforeExportLocal: async () => {
        // Flush and stop the local host before opening local storage directly to export a consistent snapshot.
        if (server)
          await server.stop(QUIT_SNAPSHOT_MS, QUIT_SNAPSHOT_MS + 1000);
        else {
          await host?.dispose(QUIT_SNAPSHOT_MS);
          host = undefined;
        }
      },
      rollbackLocal: async () => {
        // If sign-in upload failed after stopping the local host, bring it back so the user stays local.
        if (server) await bootServer();
        else await boot();
      },
      onSignedIn: async session => {
        connectRemoteAccount(session);
        setTimeout(() => window.browserWindow?.webContents.reload(), 50);
      },
      onSignedOut: async () => {
        remoteAccount?.stop();
        remoteAccount = undefined;

        if (server) await bootServer();
        else {
          await filesBack();
          await boot();
        }

        setTimeout(() => window.browserWindow?.webContents.reload(), 50);
      },
    }),
  };
}

/** Connects the desktop window to the signed-in user's remote cloud account server. */
function connectRemoteAccount(session: StoredAccountSession): void {
  remoteAccount?.stop();
  const bridge = new RemoteAccountBridge(
    session.serverUrl,
    session.token,
    () => {
      void account
        .signOut({
          onSignedOut: async () => {
            remoteAccount?.stop();
            remoteAccount = undefined;

            if (server) await bootServer();
            else {
              await filesBack();
              await boot();
            }

            window.browserWindow?.webContents.reload();
          },
        })
        .catch(() => {});
    },
  );

  remoteAccount = bridge;
  bootApp(async () => []);
}

/** Builds the host in main on the current userData folder, with the desktop's own parts. */
async function boot(): Promise<Host> {
  // Built on every boot: the dev build can switch the data folder between boots.
  const built = await createHost({
    env: {
      ...electronEnv(window, browser.control, threadId =>
        host?.context.notificationClicked(threadId),
      ),
      ...(leftBehind && {legacyDataDirs: [leftBehind]}),
    },
    events,
  });

  bootApp(async place => built.context.placeFolders(place));
  built.context.places = tabs;
  // The window may have come to the front before this host existed; later changes arrive through onFocusChange.
  built.context.windowFocus(window.focused);
  host = built;
  // Connect MCP servers ahead of the first message, once the window has had its first calls answered.
  setTimeout(() => {
    if (host === built) void built.context.mcp.start().catch(() => {});
  }, 1_000);

  return built;
}

/** Starts the local server on the current userData folder, and the desktop's own parts beside it. */
function bootServer(): Promise<void> {
  const proc = server as ServerProcess;

  bootApp(place => proc.call<Folder[]>('placeFolders', place));

  return proc.start({
    ...hostBasics(),
    ...(leftBehind && {legacyDataDirs: [leftBehind]}),
    ...(app.isPackaged && {
      shellPathCache: join(app.getPath('userData'), 'shell-path.txt'),
    }),
    focused: window.focused,
  });
}

/** Longest the app waits on quit for the last snapshots. */
const QUIT_SNAPSHOT_MS = 5000;

/** Runs a shutdown step without letting an error in one skip the rest (especially `server.stop`). */
function safeDispose(step: () => void): void {
  try {
    step();
  } catch {
    // Best-effort during shutdown; never block server teardown or app quit.
  }
}

async function shutdown(): Promise<void> {
  await account.stopBackgroundSync().catch(() => {});
  safeDispose(() => terminals?.shutdown());
  safeDispose(() => remoteAccount?.stop());
  remoteAccount = undefined;

  if (quitting) {
    safeDispose(() => find.dispose());
    safeDispose(() => browser.dispose());
  }

  if (server) await server.stop(QUIT_SNAPSHOT_MS, QUIT_SNAPSHOT_MS + 1000);
  else await host?.dispose(QUIT_SNAPSHOT_MS);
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

  if (server) await bootServer();
  else {
    await filesBack();
    await boot();
  }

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
  window.onFocusChange = focused => {
    if (remoteAccount) return;
    if (server) server.push('windowFocus', focused);
    else host?.context.windowFocus(focused);
  };

  if (server) {
    // The page asks for its port when its preload runs, on every load; only the app's own window may have one.
    ipcMain.on(HOST_PORT_REQUEST, e => {
      if (!window.isTrustedSender(e)) return;
      if (remoteAccount) remoteAccount.connect(e.sender);
      else void server.connect(e.sender);
    });

    const signedIn = account.current;

    if (signedIn) {
      connectRemoteAccount(signedIn);
      // Best-effort sync of local `gh auth token` at launch when signed in.
      void account.syncGhToken().catch(() => {});
      // Resume any pending background upload from an earlier fast sign-in.
      account.resumeBackgroundSyncIfNeeded();
    } else {
      // Started before the window, so it reads its files while Chromium loads the page.
      void bootServer();
    }

    window.open();
    mark('window-created');
  } else {
    window.open();
    mark('window-created');
    await filesBack();
    await boot();
  }

  mark('host-built');
  // Read from the data folder directly, so previews never wait on the host (or need it, with the server on).
  handlePreviews(
    threadId => threadAttachmentsDir(app.getPath('userData'), threadId),
    () => stagedDir(app.getPath('userData')),
    () =>
      remoteAccount
        ? {serverUrl: remoteAccount.serverUrl, token: remoteAccount.token}
        : null,
  );

  window.onClosed = () => host?.context.fileWatch.stop();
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
/** The quit dialog is up (or about to be); another Cmd+Q meanwhile is the same request. */
let askingToQuit = false;

/** Longest a quit may take in all; past it the app exits anyway rather than linger as an invisible process. */
const QUIT_HARD_MS = QUIT_SNAPSHOT_MS + 3000;

/** Commands the agent left running in the background, wherever the host runs; 0 when it can't say. */
async function runningJobs(): Promise<number> {
  if (!server) return host?.context.threads.runningJobs() ?? 0;

  return Promise.race([
    server.call<number>('runningJobs').catch(() => 0),
    new Promise<number>(resolve => setTimeout(() => resolve(0), 1000)),
  ]);
}

/** Asks before quitting stops commands the agent left running in the background; false when the user stays. */
async function confirmStopJobs(): Promise<boolean> {
  const running = await runningJobs();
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
  if (quitting || askingToQuit) return;
  askingToQuit = true;
  void confirmStopJobs().then(go => {
    askingToQuit = false;
    if (!go || quitting) return;
    quitting = true;
    // MCP servers and terminals have no deadline of their own; a hung one mustn't keep the app alive.
    setTimeout(() => app.exit(0), QUIT_HARD_MS).unref();
    void shutdown().finally(() => {
      quitReady = true;
      app.quit();
    });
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
