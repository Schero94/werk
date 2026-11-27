import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  CloudIcon,
  FolderIcon,
  GitBranchIcon,
  GitForkIcon,
  LaptopIcon,
} from 'lucide-react';
import type {ReactNode} from 'react';

/**
 * Where a thread works, as its row's second line says it: the worktree's name, Cloud, the branch Local has checked
 * out. In a project without git (`localBranch` null), Home names its folder so its rows keep two lines beside
 * git projects' (`folder`); a project's own column leaves the line out, as every row there would say the same.
 */
export function threadPlace(
  thread: Pick<ThreadSummary, 'worktreeId' | 'placement'>,
  project: Project | undefined,
  localBranch: string | null,
  folder: boolean,
): {icon: ReactNode; label: string} | null {
  if (thread.worktreeId) {
    const w = project?.worktrees.find(x => x.id === thread.worktreeId);

    return {
      icon: <GitForkIcon size={10} />,
      label: w?.name ?? 'Worktree',
    };
  }

  if (thread.placement === 'cloud')
    return {icon: <CloudIcon size={10} />, label: 'Cloud'};

  // As the worktree list draws Local: by its branch with the branch icon, or as Local on the laptop when unknown.
  if (!localBranch) {
    if (!folder) return null;

    const path = project?.sources.find(s => s.kind === 'folder')?.path;
    const label = path?.split(/[\\/]/).findLast(Boolean) ?? project?.name;

    return label ? {icon: <FolderIcon size={10} />, label} : null;
  }

  return {
    icon:
      localBranch === 'Local' ? (
        <LaptopIcon size={10} />
      ) : (
        <GitBranchIcon size={10} />
      ),
    label: localBranch,
  };
}
