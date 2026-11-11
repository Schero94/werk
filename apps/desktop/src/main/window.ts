import {existsSync, statSync} from 'node:fs';
import {extname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

import type {Pushes} from '@rokura/protocol/host-api/ipc';
import {pushChannels} from '@rokura/protocol/host-api/ipc-channels';
import {PREVIEW_SCHEME} from '@rokura/protocol/host-api/preview';
import {
  BrowserWindow,
  type IpcMainInvokeEvent,
  nativeTheme,
  shell,
} from 'electron';

/**
 * The mascot app icon, rendered from resources/icon.svg. Resolved from the built main folder:
 * out/main/ for `dev` and `start`, .stable/out/main/ for `stable`.
 */
export const APP_ICON =
  [
    join(__dirname, '../../resources/icon.png'),
    join(__dirname, '../../../resources/icon.png'),
  ].find(p => existsSync(p)) ?? join(__dirname, '../../resources/icon.png');

/** Local files a link may open: ones that only get viewed. Scripts, apps and anything executable stay blocked. */
const VIEWABLE = new Set(
  '.html .htm .pdf .png .jpg .jpeg .gif .webp .svg .txt .md .csv .json'.split(
    ' ',
  ),
);

/** Opens a file:// link in its default app when it names an existing, viewable file; otherwise does nothing. */
function openViewableFile(url: string): void {
  let path: string;

  try {
    path = fileURLToPath(url);
  } catch {
    return;
  }

  if (!VIEWABLE.has(extname(path).toLowerCase())) return;
  if (!statSync(path, {throwIfNoEntry: false})?.isFile()) return;
  void shell.openPath(path);
}

/** The app's single window, and the only page allowed to talk to the main process. */
export class MainWindow {
  private win: BrowserWindow | null = null;
  /** Called whenever the window comes to the front. */
  onFocus: (() => void) | null = null;

  get browserWindow(): BrowserWindow | null {
    return this.win;
  }

  open(): void {
    // Every theme is light, so the native glass must be too; in system dark mode it would come out smoky grey.
    if (process.platform === 'darwin') nativeTheme.themeSource = 'light';
    // In dev, watch-mode restarts would steal focus on every main/core change, so the window opens in the background.
    const isDev = Boolean(process.env.ELECTRON_RENDERER_URL);
    // Hidden until the page has painted, so the user never sees an empty glass frame.
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 820,
      minWidth: 800,
      minHeight: 480,
      title: 'n8n Loop',
      // macOS gets a glass shell: native vibrancy behind a transparent page, with the floor tinted in CSS (base.css).
      ...(process.platform === 'darwin'
        ? {
            vibrancy: 'under-window' as const,
            visualEffectState: 'followWindow' as const,
            backgroundColor: '#00000000',
          }
        : {backgroundColor: '#ece9e2'}),
      // macOS takes its icon from the dock instead (see index.ts).
      ...(process.platform !== 'darwin' && existsSync(APP_ICON)
        ? {icon: APP_ICON}
        : {}),
      // The window controls sit centred in the renderer's 40px top bar (see window-bar.tsx).
      titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
      ...(process.platform === 'darwin'
        ? {trafficLightPosition: {x: 16, y: 13}}
        : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    // Links in agent output open in the system browser, never inside the app.
    win.webContents.setWindowOpenHandler(({url}) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      else if (url.startsWith('file:')) openViewableFile(url);

      return {action: 'deny'};
    });

    win.webContents.on('will-navigate', e => e.preventDefault());
    // Component previews run agent-written code in frames; they may only show their own page.
    win.webContents.on('will-frame-navigate', e => {
      if (
        !e.isMainFrame &&
        !e.url.startsWith(`${PREVIEW_SCHEME}:`) &&
        !e.url.startsWith('about:')
      )
        e.preventDefault();
    });

    if (process.env.ELECTRON_RENDERER_URL)
      void win.loadURL(process.env.ELECTRON_RENDERER_URL);
    else void win.loadFile(join(__dirname, '../renderer/index.html'));

    win.once('ready-to-show', () => (isDev ? win.showInactive() : win.show()));

    win.on('focus', () => this.onFocus?.());
    win.on('enter-full-screen', () => this.push('fullscreenChanged', true));
    win.on('leave-full-screen', () => this.push('fullscreenChanged', false));
    win.on('closed', () => {
      this.win = null;
    });

    this.win = win;
  }

  push<K extends keyof Pushes>(name: K, payload: Pushes[K]): void {
    if (this.win && !this.win.isDestroyed())
      this.win.webContents.send(pushChannels[name], payload);
  }

  /** Several session events in one message; the preload hands them to `onEvent` listeners one at a time. */
  pushEvents(events: Pushes['event'][]): void {
    if (this.win && !this.win.isDestroyed())
      this.win.webContents.send(pushChannels.event, events);
  }

  /** Whether an IPC call comes from the app's own page, not from a frame or page that got loaded some other way. */
  isTrustedSender = (e: IpcMainInvokeEvent): boolean => {
    const url = e.senderFrame?.url;
    if (!url || e.senderFrame !== this.win?.webContents.mainFrame) return false;
    if (process.env.ELECTRON_RENDERER_URL)
      return url.startsWith(process.env.ELECTRON_RENDERER_URL);

    return url.startsWith(pathToFileURL(join(__dirname, '../renderer/')).href);
  };
}
