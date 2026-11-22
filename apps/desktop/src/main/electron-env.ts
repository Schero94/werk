import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

import {
  type DesktopShell,
  type HostEnv,
  type ImageCodec,
  plainCipher,
} from '@n8n-loop/host';
import {FeatureFlagId} from '@n8n-loop/protocol';
import {localSandboxes} from '@n8n-loop/sandbox';
import {
  app,
  dialog,
  type NativeImage,
  nativeImage,
  Notification,
  shell,
} from 'electron';

import {inspectPage} from './page-inspector';
import type {MainWindow} from './window';

function fit(image: NativeImage, edge: number): NativeImage {
  const {width, height} = image.getSize();
  if (Math.max(width, height) <= edge) return image;

  return width >= height
    ? image.resize({width: edge, quality: 'good'})
    : image.resize({height: edge, quality: 'good'});
}

/**
 * Electron's image library, which also sniffs pasted images stored without an extension. Only main has `nativeImage`,
 * so the server process calls these over the bridge.
 */
export const electronImages: ImageCodec = {
  async downscale(bytes, mediaType, edge) {
    const image = nativeImage.createFromBuffer(bytes);
    const {width, height} = image.getSize();
    if (image.isEmpty() || Math.max(width, height) <= edge) return bytes;
    const small = fit(image, edge);

    return mediaType === 'image/png' ? small.toPNG() : small.toJPEG(85);
  },
  async dataUrl(file, edge) {
    const image = nativeImage.createFromPath(file);
    if (image.isEmpty()) return null;

    return (edge ? fit(image, edge) : image).toDataURL();
  },
};

const exec = promisify(execFile);

/** What main does for the host that needs Electron; `onNotificationClick` tells the host which thread to open. */
export function desktopShell(
  window: MainWindow,
  browser: DesktopShell['browser'] | undefined,
  onNotificationClick: (threadId: string) => void,
): DesktopShell {
  return {
    ...(browser ? {browser} : {}),
    openPath: path => shell.openPath(path),
    showItemInFolder: path => shell.showItemInFolder(path),
    openExternal: url => shell.openExternal(url),
    async pickFolders(defaultPath) {
      const win = window.browserWindow;
      if (!win) return [];
      const result = await dialog.showOpenDialog(win, {
        title: 'Add folders',
        properties: ['openDirectory', 'createDirectory', 'multiSelections'],
        defaultPath,
      });

      return result.canceled ? [] : result.filePaths;
    },
    async pickSaveFile(defaultPath, filter, title) {
      const win = window.browserWindow;
      if (!win) return null;
      const result = await dialog.showSaveDialog(win, {
        title,
        defaultPath,
        filters: [filter],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      });

      return result.canceled || !result.filePath ? null : result.filePath;
    },
    async pickOpenFile(filter) {
      const win = window.browserWindow;
      if (!win) return null;
      const result = await dialog.showOpenDialog(win, {
        title: 'Import thread',
        properties: ['openFile'],
        filters: [filter],
      });

      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    notify({title, body, threadId}) {
      if (!Notification.isSupported()) return;
      const note = new Notification({title, body});

      note.on('click', () => {
        // On macOS the window may have been closed while the app kept running.
        if (!window.browserWindow) window.open();
        const win = window.browserWindow;
        if (win?.isMinimized()) win.restore();
        win?.show();
        win?.focus();
        if (threadId) onNotificationClick(threadId);
      });

      note.show();
    },
    inspectPage,
    async openInBrowser(path) {
      const browser = await app
        .getApplicationInfoForProtocol('https://')
        .catch(() => null);

      if (process.platform === 'darwin' && browser?.path) {
        await exec('open', ['-a', browser.path, path]);
      } else {
        await shell.openExternal(pathToFileURL(path).href);
      }
    },
  };
}

/**
 * The skills shipped with the app: copied next to it by electron-builder (extraResources), read from the repo in dev.
 */
function appSkillsDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'skills')
    : join(app.getAppPath(), '..', '..', 'packages', 'host', 'skills');
}

/**
 * What the host is told about where it runs that plain values can carry, so the server process gets the same as an
 * in-process host: the current userData folder (which the dev build can switch), the app, its skills, flag defaults.
 */
export function hostBasics(): Pick<
  HostEnv,
  'dataDir' | 'homeDir' | 'app' | 'appSkillsDir' | 'featureFlags'
> & {app: NonNullable<HostEnv['app']>; appSkillsDir: string} {
  return {
    dataDir: app.getPath('userData'),
    homeDir: homedir(),
    app: {version: app.getVersion(), electron: process.versions.electron},
    appSkillsDir: appSkillsDir(),
    // The dev build starts with every feature still being built on; Settings → Feature flags can still turn one off.
    ...(!app.isPackaged && {
      featureFlags: Object.fromEntries(
        FeatureFlagId.options.map(id => [id, true]),
      ),
    }),
  };
}

/** The host environment of the desktop app when the host runs in main. */
export function electronEnv(
  window: MainWindow,
  browser: DesktopShell['browser'] | undefined,
  onNotificationClick: (threadId: string) => void,
): HostEnv {
  return {
    ...hostBasics(),
    // Secrets live in auth.json, readable only by the user; the OS keychain is never used.
    cipher: plainCipher,
    images: electronImages,
    sandboxes: localSandboxes('auto'),
    desktop: desktopShell(window, browser, onNotificationClick),
  };
}
