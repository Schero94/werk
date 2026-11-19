import {mkdirSync} from 'node:fs';
import path from 'node:path';

import type {ProjectInput} from '@n8n-loop/protocol/host-api/inputs';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {refreshRepoIdentities} from '../git/repo-identity';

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
  path.join(homeDir, 'n8n Loop', 'Personal');

/**
 * Projects need a folder or a repository: it is where shell commands run. A cloud-only host has no folders of its own
 * to offer, so its projects are repositories.
 */
function requireFolder(input: ProjectInput, cloudOnly = false): ProjectInput {
  if (input.sources.length === 0)
    throw new Error(
      cloudOnly
        ? 'Add at least one repository.'
        : 'Add at least one folder or repository.',
    );
  if (cloudOnly && input.sources.some(s => s.kind === 'folder'))
    throw new Error(
      'This host runs every thread in the cloud, so projects are git repositories, not folders.',
    );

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
      const project = store.createProject(
        requireFolder(input, ctx.env.cloudOnly),
      );

      ctx.activate(project.id, null);
      void refreshRepoIdentities(store, project.id);
    },

    // Opens the project on the Personal folder, making both when they don't exist yet.
    createPersonalProject() {
      if (ctx.env.cloudOnly)
        throw new Error(
          'This host runs every thread in the cloud; add a project from a git repository instead.',
        );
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
          icon: {glyph: 'stack', color: 'blush'},
        });

      // A new one goes first, above the projects an import just brought in; one already there stays where it was put.
      if (!existing) store.moveProject(project.id, 0);
      ctx.activate(project.id, null);
    },

    updateProject(id, input) {
      const memoryWas = Boolean(
        store.projects.find(p => p.id === id)?.memoryOff,
      );

      if (store.updateProject(id, requireFolder(input, ctx.env.cloudOnly))) {
        ctx.threads.invalidateAll(id);
        void refreshRepoIdentities(store, id);
      } else if (
        Boolean(store.projects.find(p => p.id === id)?.memoryOff) !== memoryWas
      ) {
        // Memory is part of every thread's tools and context.
        ctx.threads.invalidateAll(id);
      }

      ctx.broadcastWorkspace();
      // The project's options don't change what the open thread did, so its events stay out of the push.
      if (store.activeProjectId === id) ctx.broadcastSession(false);
    },

    moveProject(id, index) {
      store.moveProject(id, index);
      ctx.broadcastWorkspace();
    },

    deleteProject(id) {
      const wasActive = store.activeProjectId === id;
      for (const threadId of store.deleteProject(id))
        ctx.threads.discard(threadId);
      ctx.places?.closeProject(id);
      if (wasActive) ctx.activate(store.activeProjectId, null);
      else ctx.broadcastWorkspace();
    },
  };
}
