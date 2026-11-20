import {
  type AppContext,
  type Handlers,
  type Place,
  sandboxMounts,
} from '@n8n-loop/host';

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

/** The tabs beside threads, and the shells of their terminal tabs: only on the computer running the host. */
export function terminalHandlers(
  ctx: AppContext,
  tabs: Tabs,
  terminals: Terminals,
): TabHandlers {
  const {store} = ctx;

  /** The checkout's folders: the worktree's copies of git folders, if it is one. */
  function folders(place: Place) {
    const project = store.project(place.projectId);
    if (!project) throw new Error('Project not found.');
    const worktree = place.worktreeId
      ? project.worktrees?.find(w => w.id === place.worktreeId)
      : undefined;

    if (place.worktreeId && !worktree) throw new Error('Worktree not found.');

    return sandboxMounts(project.sources, worktree);
  }

  return {
    getTabs(place) {
      return tabs.list(place);
    },

    openTerminalTab(place, owner, index = 0) {
      const folder = folders(place)[index];
      if (!folder)
        throw new Error("That folder isn't in this project anymore.");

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
