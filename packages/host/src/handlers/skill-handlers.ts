import {listSkills, skillRoots} from '@n8n-loop/core';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';

type SkillDeps = Pick<AppContext, 'env' | 'learnedFor' | 'mcpProject'>;

function skillsFor(ctx: SkillDeps, projectId: string | undefined) {
  const project = projectId ? ctx.mcpProject(projectId) : undefined;
  if (projectId && !project) throw new Error('Project not found.');

  return listSkills(
    project?.id ?? null,
    skillRoots(
      project?.dirs ?? [],
      undefined,
      ctx.env.appSkillsDir,
      projectId ? ctx.learnedFor(projectId)?.dir : undefined,
    ),
  );
}

export function skillHandlers(
  ctx: SkillDeps,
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
