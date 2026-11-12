import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

import type {
  DesktopShell,
  HostEnv,
  ImageCodec,
  SecretCipher,
} from '@rokura/host';
import {localSandboxes} from '@rokura/sandbox';
import {
  app,
  dialog,
  type NativeImage,
  nativeImage,
  safeStorage,
  shell,
} from 'electron';

import {inspectPage} from './page-inspector';
import type {MainWindow} from './window';

/** Secrets encrypted with the OS keychain, base64-encoded: the format settings have always used on desktop. */
export const keychainCipher: SecretCipher = {
  encrypt(value) {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('OS encryption is unavailable; cannot store API keys.');

    // On Linux without a keyring, Electron falls back to a fixed, publicly known key: effectively plaintext.
    if (
      process.platform === 'linux' &&
      safeStorage.getSelectedStorageBackend() === 'basic_text'
    ) {
      throw new Error(
        "No system keyring found (e.g. GNOME Keyring or KWallet), so keys can't be stored securely. Use environment variables instead.",
      );
    }

    return safeStorage.encryptString(value).toString('base64');
  },
  decrypt(value) {
    try {
      return safeStorage.decryptString(Buffer.from(value, 'base64'));
    } catch {
      return undefined;
    }
  },
};

function fit(image: NativeImage, edge: number): NativeImage {
  const {width, height} = image.getSize();
  if (Math.max(width, height) <= edge) return image;

  return width >= height
    ? image.resize({width: edge, quality: 'good'})
    : image.resize({height: edge, quality: 'good'});
}

/** Electron's image library, which also sniffs pasted images stored without an extension. */
export const electronImages: ImageCodec = {
  downscale(bytes, mediaType, edge) {
    const image = nativeImage.createFromBuffer(bytes);
    const {width, height} = image.getSize();
    if (image.isEmpty() || Math.max(width, height) <= edge) return bytes;
    const small = fit(image, edge);

    return mediaType === 'image/png' ? small.toPNG() : small.toJPEG(85);
  },
  dataUrl(file, edge) {
    const image = nativeImage.createFromPath(file);
    if (image.isEmpty()) return null;

    return (edge ? fit(image, edge) : image).toDataURL();
  },
};

const exec = promisify(execFile);

function desktopShell(
  window: MainWindow,
  browser?: DesktopShell['browser'],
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
    isFocused: () => window.browserWindow?.isFocused() ?? false,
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

/** The host environment of the desktop app, on the current userData folder (which the dev build can switch). */
export function electronEnv(
  window: MainWindow,
  browser?: DesktopShell['browser'],
): HostEnv {
  return {
    dataDir: app.getPath('userData'),
    homeDir: homedir(),
    cipher: keychainCipher,
    images: electronImages,
    sandboxes: localSandboxes('auto'),
    desktop: desktopShell(window, browser),
  };
}
