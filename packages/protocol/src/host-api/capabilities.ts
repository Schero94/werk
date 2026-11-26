import type {invokeChannels, pushChannels} from './ipc-channels.ts';

/**
 * Where a call can be served. `portable` calls only need the host's data folder, git and the sandbox, so any host
 * (the desktop app, a headless server on the laptop, a cloud container) can answer them. `local-only` calls need the
 * machine the user sits at: a native dialog, the file manager, a shell attached to a terminal, the dev build's tools.
 * Clients talking to a remote host hide what it can't do.
 */
export type Capability = 'portable' | 'local-only';

type InvokeName = keyof typeof invokeChannels;
type PushName = keyof typeof pushChannels;

const LOCAL_ONLY_INVOKES = [
  'pickFolders',
  'saveThreadExport',
  'openThreadImport',
  'openAttachment',
  'saveImage',
  'openPlace',
  'openSkill',
  'themes',
  'openThemes',
  'scanImports',
  'runImport',
  'filePath',
  'openFile',
  'pagePath',
  'openPage',
  'savePage',
  'getTabs',
  'openTerminalTab',
  'restartTab',
  'renameTab',
  'closeTab',
  'adoptTabs',
  'terminalSnapshot',
  'terminalWrite',
  'terminalResize',
  'terminalClear',
  'browserTabs',
  'browserOpen',
  'browserClose',
  'browserNavigate',
  'browserGo',
  'browserSetBounds',
  'browserThumb',
  'findOpen',
  'findQuery',
  'findStep',
  'findClose',
  'findRefresh',
  'findEditorResult',
  'devData',
  'devDataUse',
  'devDataDelete',
  'devDataReveal',
  'devAppearance',
  'updateState',
  'updateCheck',
  'updateInstall',
  'listPorts',
  'stopPort',
  'listAgentSessions',
  'searchAgentSessions',
  'revealAgentSessionFile',
  'readAgentSessionTranscript',
  'watchFiles',
  'unwatchFiles',
  'watchCheckout',
  'unwatchCheckout',
] as const satisfies readonly InvokeName[];

const LOCAL_ONLY_PUSHES = [
  'terminalData',
  'terminalExit',
  'tabsChanged',
  'fullscreenChanged',
  'frameEscape',
  'closeKey',
  'newKey',
  'newTabKey',
  'browserChanged',
  'findShow',
  'findResult',
  'findEditor',
  'updateChanged',
  'filesChanged',
  'checkoutChanged',
  'themesChanged',
] as const satisfies readonly PushName[];

export type LocalInvokeName = (typeof LOCAL_ONLY_INVOKES)[number];
export type LocalPushName = (typeof LOCAL_ONLY_PUSHES)[number];

/** What the host a client is connected to can do beyond the portable calls every host serves. */
export interface HostCapabilities {
  /** The host runs on the machine the user sits at, so `local-only` calls work. */
  local: boolean;
}

const localInvokes: ReadonlySet<string> = new Set(LOCAL_ONLY_INVOKES);
const localPushes: ReadonlySet<string> = new Set(LOCAL_ONLY_PUSHES);

export const invokeCapability = (name: InvokeName): Capability =>
  localInvokes.has(name) ? 'local-only' : 'portable';

export const pushCapability = (name: PushName): Capability =>
  localPushes.has(name) ? 'local-only' : 'portable';
