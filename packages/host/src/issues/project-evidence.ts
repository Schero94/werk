import type {WorkspaceGroup} from '@n8n-werk/protocol/host-api/types';

import type {AppContext} from '../app-context';
import type {StoredWorktree} from '../sources';
import type {StoredProject, ThreadMeta} from '../stores/workspace/types';

export function projectScope(
  ctx: AppContext,
  projectId: string,
  groupId: string,
): {
  project: StoredProject;
  group: WorkspaceGroup | undefined;
  isDefault: boolean;
  trees: StoredWorktree[];
  visible: ThreadMeta[];
} {
  const project = ctx.store.project(projectId);
  if (!project) throw new Error('Workspace not found.');
  const group = project.groups?.find(g => g.id === groupId);
  const isDefault = groupId === 'default';
  if (!group && !isDefault)
    throw new Error('Project not found in this workspace.');
  const trees = (project.worktrees ?? []).filter(
    w =>
      !ctx.cloudHidden(w) &&
      (project.groups?.find(
        g => g.id !== 'default' && g.worktreeIds.includes(w.id),
      )?.id ?? 'default') === groupId,
  );

  const ids = new Set(trees.map(w => w.id));
  const visible = ctx.store.threads
    .filter(
      t =>
        t.projectId === projectId &&
        !t.archivedAt &&
        !t.reviewOf &&
        !t.automationId &&
        !t.privateTo &&
        !ctx.cloudHidden(t) &&
        (t.worktreeId ? ids.has(t.worktreeId) : isDefault),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return {project, group, isDefault, trees, visible};
}
