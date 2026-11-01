import {
  contextBridge,
  type IpcRendererEvent,
  ipcRenderer,
  webUtils,
} from 'electron';

import type {RokuraApi} from '../shared/ipc';
import {invokeChannels, pushChannels} from '../shared/ipc-channels';

const api: Record<string, unknown> = {
  platform: process.platform,
  pathForFile: (file: File) => webUtils.getPathForFile(file),
};

for (const [name, channel] of Object.entries(invokeChannels)) {
  api[name] = (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
}

for (const [name, channel] of Object.entries(pushChannels)) {
  api[`on${name[0]!.toUpperCase()}${name.slice(1)}`] = (
    listener: (payload: unknown) => void,
  ) => {
    const handler = (_e: IpcRendererEvent, payload: unknown) =>
      listener(payload);

    ipcRenderer.on(channel, handler);

    return () => ipcRenderer.removeListener(channel, handler);
  };
}

contextBridge.exposeInMainWorld('rokura', api as RokuraApi);
