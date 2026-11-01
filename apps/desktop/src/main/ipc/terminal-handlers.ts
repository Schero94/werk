import type {AppContext} from '../app-context';
import {sandboxMounts} from '../sources';
import type {Place} from '../tabs';
import type {Handlers} from './register';

type TabHandlers = Pick<
  Handlers,
  | 'getTabs'
  | 'openTerminalTab'
  | 'restartTab'
  | 'renameTab'
  | 'closeTab'
  | 'terminalSnapshot'
  | 'terminalWrite'
  | 'terminalResize'
  | 'terminalClear'
>;

/** The tabs beside threads, and the shells of their terminal tabs. */
export function terminalHandlers(ctx: AppContext): TabHandlers {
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
      return ctx.tabs.list(place);
    },

    openTerminalTab(place, index = 0) {
      const folder = folders(place)[index];
      if (!folder)
        throw new Error("That folder isn't in this project anymore.");

      return ctx.tabs.openTerminal(place, folder);
    },

    restartTab(place, id) {
      return ctx.tabs.restart(place, id);
    },

    renameTab(place, id, title) {
      ctx.tabs.rename(place, id, title);
    },

    closeTab(place, id) {
      ctx.tabs.close(place, id);
    },

    terminalSnapshot(id) {
      return ctx.terminals.snapshot(id);
    },

    terminalWrite(id, data) {
      ctx.terminals.write(id, data);
    },

    terminalResize(id, cols, rows) {
      ctx.terminals.resize(id, cols, rows);
    },

    terminalClear(id) {
      ctx.terminals.clear(id);
    },
  };
}
