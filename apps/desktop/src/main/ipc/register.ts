import type {Dispatcher} from '@n8n-loop/host';
import {invokes, type InvokeName} from '@n8n-loop/protocol/host-api/ipc';
import {invokeChannels} from '@n8n-loop/protocol/host-api/ipc-channels';
import {type IpcMainInvokeEvent, ipcMain} from 'electron';

/**
 * Electron IPC as one transport for the host: every call in the contract gets a channel, calls from anything but the
 * app's own window are rejected, and the dispatcher parses the arguments and runs the handler.
 */
export function ipcAdapter(
  dispatcher: Dispatcher,
  trusted: (e: IpcMainInvokeEvent) => boolean,
): void {
  for (const name of Object.keys(invokes) as InvokeName[]) {
    ipcMain.handle(invokeChannels[name], (e, ...raw: unknown[]) => {
      if (!trusted(e)) throw new Error('Blocked IPC from an untrusted sender.');

      return dispatcher.callSync(name, raw);
    });
  }
}
