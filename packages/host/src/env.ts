import type {CloudProvider, SandboxFactory} from '@rokura/sandbox';

import type {PageInspector} from './canvas-check';

/**
 * Encrypts secrets (API keys, MCP secrets and tokens) before they're saved in settings. The desktop app uses the OS
 * keychain; a headless host uses a key it's given (`KeyCipher`).
 */
export interface SecretCipher {
  /** Throws, saying why, when secrets can't be stored safely here. */
  encrypt(value: string): string;
  /** Undefined when the value can't be decrypted, e.g. it was saved by another machine. */
  decrypt(value: string): string | undefined;
}

/**
 * The machine the user sits at, for the few things a host does on it: opening files and folders and links. A headless
 * host has none, and the calls that need it are `local-only` in the contract.
 */
export interface DesktopShell {
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): void;
  openExternal(url: string): Promise<void>;
  /** Asks the user for folders; empty when they cancel. */
  pickFolders(defaultPath: string): Promise<string[]>;
  /** Whether the user is looking at the app right now, so a finished turn counts as seen. */
  isFocused(): boolean;
  /** Opens a file in the default web browser, whatever app its type would normally open in. */
  openInBrowser(path: string): Promise<void>;
  /** Draws a page in a hidden window and runs a check in it, so a canvas is checked before the user sees it. */
  inspectPage?: PageInspector;
}

/** Image work for attachments. The desktop app uses Electron's; `passthroughImages` does none. */
export interface ImageCodec {
  /** The image no larger than `edge` on its longest side, in the same format; the bytes as they were when it can't. */
  downscale(
    bytes: Buffer,
    mediaType: 'image/png' | 'image/jpeg',
    edge: number,
  ): Buffer;
  /** A data URL of the image at a file, fitted within `edge` when given, or null when it isn't an image it can read. */
  dataUrl(file: string, edge?: number): string | null;
}

/** No resizing or sniffing: images are kept as they are, and files without a known image type aren't previewed. */
export const passthroughImages: ImageCodec = {
  downscale: bytes => bytes,
  dataUrl: () => null,
};

/** What a host needs from where it runs, so nothing below the edge depends on Electron. */
export interface HostEnv {
  /** Where settings, the workspace, threads, worktrees and caches live. */
  dataDir: string;
  /** The user's home folder, e.g. for the Personal project. */
  homeDir: string;
  cipher: SecretCipher;
  images: ImageCodec;
  /** Where threads run: seatbelt on the desktop, unisolated in tests, a container on a cloud host. */
  sandboxes: SandboxFactory;
  /** Where cloud threads' boxes come from; absent to use Daytona with the key saved in settings. */
  cloudProvider?: CloudProvider;
  /**
   * Every thread runs in the cloud and projects are repositories known by URL: a cloud host has no folders of its own to
   * offer threads.
   */
  cloudOnly?: boolean;
  /** Absent on a headless host. */
  desktop?: DesktopShell;
}

/** The desktop shell, or an error saying the call needs the machine the user sits at. */
export function requireDesktop(env: HostEnv): DesktopShell {
  if (!env.desktop)
    throw new Error('This only works in the desktop app on this computer.');

  return env.desktop;
}
