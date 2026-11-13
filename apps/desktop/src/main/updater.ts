import type {Handlers} from '@n8n-loop/host';
import type {UpdateState} from '@n8n-loop/protocol/host-api/ipc';
import {app, BrowserWindow} from 'electron';
import {autoUpdater} from 'electron-updater';

type UpdateHandlers = Pick<
  Handlers,
  'updateState' | 'updateCheck' | 'updateInstall'
>;

/** How often a running app looks for a new release. */
const CHECK_EVERY_MS = 30 * 60 * 1000;
/** The first check waits until startup is over. */
const FIRST_CHECK_MS = 15_000;
/** Longest the clean shutdown may hold up an install; past it the update installs anyway. */
const INSTALL_SHUTDOWN_MS = 8000;

/**
 * Keeps the app on the latest release published to GitHub (see `publish` in electron-builder.yml): checks on launch
 * and every 30 minutes, downloads in the background, and installs on restart or the next quit. The dev build doesn't update.
 */
export class Updater {
  private state: UpdateState;

  constructor(
    private readonly onChange: (state: UpdateState) => void,
    /** Stops the app cleanly (snapshots, shells) before the update replaces it. */
    private readonly beforeInstall: () => Promise<void>,
  ) {
    this.state = {
      version: app.getVersion(),
      status: app.isPackaged ? 'idle' : 'disabled',
    };
  }

  start(): void {
    if (!app.isPackaged) return;
    // End-to-end tests (scripts/e2e-update.mjs) serve releases from a local folder instead of GitHub.
    const feed = process.env.LOOP_UPDATE_FEED;
    if (feed) autoUpdater.setFeedURL({provider: 'generic', url: feed});
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => this.set({status: 'checking'}));
    autoUpdater.on('update-not-available', () => this.set({status: 'latest'}));
    autoUpdater.on('update-available', info =>
      this.set({status: 'downloading', next: info.version, percent: 0}),
    );

    autoUpdater.on('download-progress', p =>
      this.set({status: 'downloading', percent: Math.round(p.percent)}),
    );

    autoUpdater.on('update-downloaded', info =>
      this.set({status: 'ready', next: info.version, percent: 100}),
    );

    autoUpdater.on('error', e =>
      // A download that's already done stays installable even if a later check fails.
      this.state.status === 'ready'
        ? undefined
        : this.set({status: 'error', error: e.message}),
    );

    setTimeout(
      () => void this.check(),
      Number(process.env.LOOP_UPDATE_FIRST_CHECK_MS) || FIRST_CHECK_MS,
    ).unref();

    setInterval(() => void this.check(), CHECK_EVERY_MS).unref();
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = {...this.state, ...patch};
    if (patch.status && patch.status !== 'error') delete this.state.error;
    this.onChange(this.state);
  }

  private async check(): Promise<UpdateState> {
    // Busy or already downloaded: nothing to look for.
    if (
      ['disabled', 'checking', 'downloading', 'ready', 'installing'].includes(
        this.state.status,
      )
    )
      return this.state;

    try {
      await autoUpdater.checkForUpdates();
    } catch (e) {
      this.set({status: 'error', error: (e as Error).message});
    }

    return this.state;
  }

  handlers(): UpdateHandlers {
    return {
      updateState: () => this.state,
      updateCheck: () => this.check(),
      updateInstall: async () => {
        if (this.state.status !== 'ready') return;
        this.set({status: 'installing'});
        // The shutdown and the bundle swap take several seconds; hide the windows so the click visibly does something.
        for (const win of BrowserWindow.getAllWindows()) win.hide();
        // A hung MCP server or shell mustn't keep the update from installing.
        await Promise.race([
          this.beforeInstall().catch(() => undefined),
          new Promise(resolve => setTimeout(resolve, INSTALL_SHUTDOWN_MS)),
        ]);

        autoUpdater.quitAndInstall();
      },
    };
  }
}
