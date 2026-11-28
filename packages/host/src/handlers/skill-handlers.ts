import {listSkills, skillRoots} from '@n8n-loop/core';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';

type SkillDeps = Pick<AppContext, 'cloud' | 'env' | 'learnedFor' | 'projectAt'>;

/** The skills a project's threads see; in a worktree, its folders' skills come from the worktree's copies. */
async function skillsFor(
  ctx: SkillDeps,
  projectId: string | undefined,
  worktreeId: string | undefined,
) {
  const project = projectId ? ctx.projectAt(projectId, worktreeId) : undefined;
  if (projectId && !project) throw new Error('Project not found.');
  let sandbox: Awaited<ReturnType<SkillDeps['cloud']['place']>> | undefined;

  if (
    projectId &&
    project &&
    project.dirs.length === 0 &&
    ctx.cloud.available
  ) {
    try {
      sandbox = await ctx.cloud.place(projectId, worktreeId ?? null);
    } catch {
      sandbox = undefined;
    }
  }

  return listSkills(
    project?.id ?? null,
    skillRoots(
      project?.dirs ?? [],
      undefined,
      ctx.env.appSkillsDir,
      projectId ? ctx.learnedFor(projectId)?.dir : undefined,
      sandbox,
    ),
  );
}

export function skillHandlers(
  ctx: SkillDeps,
): Pick<Handlers, 'skills' | 'openSkill'> {
  return {
    async skills({projectId, worktreeId}) {
      return skillsFor(ctx, projectId, worktreeId);
    },
    async openSkill({projectId, worktreeId, file, action}) {
      const view = await skillsFor(ctx, projectId, worktreeId);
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
