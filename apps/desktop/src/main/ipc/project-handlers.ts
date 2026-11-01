import {mkdirSync} from 'node:fs';
import path from 'node:path';

import {app, dialog} from 'electron';

import type {ProjectInput} from '../../shared/inputs';
import type {AppContext} from '../app-context';
import type {Handlers} from './register';

type ProjectHandlers = Pick<
  Handlers,
  | 'getWorkspace'
  | 'pickFolders'
  | 'createProject'
  | 'createPersonalProject'
  | 'updateProject'
  | 'deleteProject'
  | 'moveProject'
>;

/** Where the Personal project lives: a folder Rokura makes for users who don't want to pick one. */
const personalFolder = () =>
  path.join(app.getPath('home'), 'Rokura', 'Personal');

/** Projects need a folder: it is where shell commands run. */
function requireFolder(input: ProjectInput): ProjectInput {
  if (!input.sources.some(a => a.kind === 'folder'))
    throw new Error('Add at least one folder.');

  return input;
}

export function projectHandlers(ctx: AppContext): ProjectHandlers {
  const {store} = ctx;

  return {
    getWorkspace() {
      ctx.syncFromDisk();

      return ctx.workspace();
    },

    async pickFolders() {
      const win = ctx.window.browserWindow;
      if (!win) return [];
      const result = await dialog.showOpenDialog(win, {
        title: 'Add folders',
        properties: ['openDirectory', 'createDirectory', 'multiSelections'],
        defaultPath: app.getPath('home'),
      });

      return result.canceled ? [] : result.filePaths;
    },

    createProject(input) {
      const project = store.createProject(requireFolder(input));
      ctx.activate(project.id, null);
    },

    // Opens the project on the Personal folder, making both when they don't exist yet.
    createPersonalProject() {
      const folder = personalFolder();
      mkdirSync(folder, {recursive: true});
      const existing = store.projects.find(p =>
        p.sources.some(a => a.kind === 'folder' && a.path === folder),
      );

      const project =
        existing ??
        store.createProject({
          name: 'Personal',
          sources: [{kind: 'folder', path: folder}],
        });

      ctx.activate(project.id, null);
    },

    updateProject(id, input) {
      if (store.updateProject(id, requireFolder(input)))
        ctx.threads.invalidateAll(id);
      ctx.broadcastWorkspace();
      if (store.activeProjectId === id) ctx.broadcastSession();
    },

    moveProject(id, index) {
      store.moveProject(id, index);
      ctx.broadcastWorkspace();
    },

    deleteProject(id) {
      const wasActive = store.activeProjectId === id;
      for (const threadId of store.deleteProject(id))
        ctx.threads.discard(threadId);
      void ctx.mcp.closeProject(id);
      ctx.tabs.closeProject(id);
      if (wasActive) ctx.activate(store.activeProjectId, null);
      else ctx.broadcastWorkspace();
    },
  };
}
