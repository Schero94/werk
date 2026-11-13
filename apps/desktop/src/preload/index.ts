import type {N8nLoopApi} from '@n8n-loop/protocol/host-api/ipc';
import {
  invokeChannels,
  pushChannels,
} from '@n8n-loop/protocol/host-api/ipc-channels';
import {
  contextBridge,
  type IpcRendererEvent,
  ipcRenderer,
  webUtils,
} from 'electron';

const api: Record<string, unknown> = {
  platform: process.platform,
  // The desktop app's host runs in its own main process, on the user's machine.
  capabilities: {local: true},
  pathForFile: (file: File) => webUtils.getPathForFile(file),
};

for (const [name, channel] of Object.entries(invokeChannels)) {
  api[name] = (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
}

for (const [name, channel] of Object.entries(pushChannels)) {
  api[`on${name[0]!.toUpperCase()}${name.slice(1)}`] = (
    listener: (payload: unknown) => void,
  ) => {
    // Main batches session events into arrays (see event-batcher.ts); listeners still get them one by one.
    const handler =
      channel === pushChannels.event
        ? (_e: IpcRendererEvent, payload: unknown) => {
            if (Array.isArray(payload)) for (const p of payload) listener(p);
            else listener(payload);
          }
        : (_e: IpcRendererEvent, payload: unknown) => listener(payload);

    ipcRenderer.on(channel, handler);

    return () => ipcRenderer.removeListener(channel, handler);
  };
}

contextBridge.exposeInMainWorld('n8nLoop', api as N8nLoopApi);
