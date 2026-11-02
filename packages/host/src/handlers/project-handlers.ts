import {mkdirSync} from 'node:fs';
import path from 'node:path';

import type {ProjectInput} from '@rokura/protocol/host-api/inputs';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {refreshRepoIdentities} from '../repo-identity';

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
const personalFolder = (homeDir: string) =>
  path.join(homeDir, 'Rokura', 'Personal');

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
      return (await ctx.env.desktop?.pickFolders(ctx.env.homeDir)) ?? [];
    },

    createProject(input) {
      const project = store.createProject(requireFolder(input));
      ctx.activate(project.id, null);
      void refreshRepoIdentities(store, project.id);
    },

    // Opens the project on the Personal folder, making both when they don't exist yet.
    createPersonalProject() {
      const folder = personalFolder(ctx.env.homeDir);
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
      const memoryWas = Boolean(
        store.projects.find(p => p.id === id)?.memoryOff,
      );

      if (store.updateProject(id, requireFolder(input))) {
        ctx.threads.invalidateAll(id);
        void refreshRepoIdentities(store, id);
      } else if (
        Boolean(store.projects.find(p => p.id === id)?.memoryOff) !== memoryWas
      ) {
        // Memory is part of every thread's tools and context.
        ctx.threads.invalidateAll(id);
      }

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
      ctx.places?.closeProject(id);
      if (wasActive) ctx.activate(store.activeProjectId, null);
      else ctx.broadcastWorkspace();
    },
  };
}
