import {
  type InvokeArgs,
  type InvokeName,
  type InvokeResult,
  invokes,
} from '@rokura/protocol/host-api/ipc';
import {invokeChannels} from '@rokura/protocol/host-api/ipc-channels';
import {type IpcMainInvokeEvent, ipcMain} from 'electron';

export type Handlers = {
  [K in InvokeName]: (
    ...args: InvokeArgs<K>
  ) => InvokeResult<K> | Promise<InvokeResult<K>>;
};

/**
 * Registers a handler for every call in the contract. Calls from anything but the app's own
 * window are rejected, and arguments are parsed against the contract before the handler runs.
 * `handlers` is read on every call, so the table can be swapped (the dev build does when it changes data folder).
 */
export function registerHandlers(
  handlers: () => Handlers,
  trusted: (e: IpcMainInvokeEvent) => boolean,
): void {
  for (const name of Object.keys(invokes) as InvokeName[]) {
    const channel = invokeChannels[name];
    const {args} = invokes[name];
    ipcMain.handle(channel, (e, ...raw: unknown[]) => {
      if (!trusted(e)) throw new Error('Blocked IPC from an untrusted sender.');
      const parsed = args.safeParse(raw);
      if (!parsed.success)
        throw new Error(parsed.error.issues[0]?.message ?? 'Invalid input.');
      const handler = handlers()[name] as (...parsed: unknown[]) => unknown;

      return handler(...parsed.data);
    });
  }
}
