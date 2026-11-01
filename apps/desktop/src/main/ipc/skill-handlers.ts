import {listSkills, skillRoots} from '@rokura/core';
import {requireDesktop} from '@rokura/host';

import type {AppContext} from '../app-context';
import type {Handlers} from './register';

function skillsFor(ctx: AppContext, projectId: string | undefined) {
  const project = projectId ? ctx.mcpProject(projectId) : undefined;
  if (projectId && !project) throw new Error('Project not found.');

  return listSkills(project?.id ?? null, skillRoots(project?.dirs ?? []));
}

export function skillHandlers(
  ctx: AppContext,
): Pick<Handlers, 'skills' | 'openSkill'> {
  return {
    async skills({projectId}) {
      return skillsFor(ctx, projectId);
    },
    async openSkill({projectId, file, action}) {
      const view = await skillsFor(ctx, projectId);
      // Only files the listing shows, so the renderer can't open arbitrary paths.
      if (![...view.skills, ...view.problems].some(s => s.file === file))
        throw new Error('Skill not found.');
      const shell = requireDesktop(ctx.env);
      if (action === 'reveal') return shell.showItemInFolder(file);
      const error = await shell.openPath(file);
      if (error) throw new Error(error);
    },
  };
}
