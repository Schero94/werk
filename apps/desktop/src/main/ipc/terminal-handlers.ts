import type {Handlers, Place} from '@n8n-loop/host';

import type {Tabs} from '../tabs';
import type {Terminals} from '../terminals';

type TabHandlers = Pick<
  Handlers,
  | 'getTabs'
  | 'openTerminalTab'
  | 'restartTab'
  | 'renameTab'
  | 'closeTab'
  | 'adoptTabs'
  | 'terminalSnapshot'
  | 'terminalWrite'
  | 'terminalResize'
  | 'terminalClear'
>;

/**
 * The tabs beside threads, and the shells of their terminal tabs: only on the computer running the host. `folders`
 * asks the host for a checkout's folders (`AppContext.placeFolders`); the only thing these need from it, and asked
 * for rather than read, so the host can run in another process.
 */
export function terminalHandlers(
  folders: (place: Place) => Promise<{name: string; path: string}[]>,
  tabs: Tabs,
  terminals: Terminals,
): TabHandlers {
  return {
    getTabs(place) {
      return tabs.list(place);
    },

    async openTerminalTab(place, owner, index = 0) {
      const folder = (await folders(place))[index];
      if (!folder)
        throw new Error("That folder isn't in this workspace anymore.");

      return tabs.openTerminal(place, folder, owner);
    },

    restartTab(place, id) {
      return tabs.restart(place, id);
    },

    renameTab(place, id, title) {
      tabs.rename(place, id, title);
    },

    closeTab(place, id) {
      tabs.close(place, id);
    },

    adoptTabs(place, from, to) {
      tabs.adopt(place, from, to);
    },

    terminalSnapshot(id) {
      return terminals.snapshot(id);
    },

    terminalWrite(id, data) {
      terminals.write(id, data);
    },

    terminalResize(id, cols, rows) {
      terminals.resize(id, cols, rows);
    },

    terminalClear(id) {
      terminals.clear(id);
    },
  };
}
