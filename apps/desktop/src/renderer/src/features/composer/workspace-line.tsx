import type {Project} from '@rokura/protocol/host-api/types';
import {GitBranchIcon} from 'lucide-react';
import {useEffect, useState} from 'react';

import {TerminalIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {SourceIcon, sourceDetail} from '@/features/projects';
import {host} from '@/lib/host';

/**
 * The quiet line under the composer: the folders the thread works in and the branch, on the left, and a button that
 * opens a terminal there, on the right. Shown under a new thread's composer and the docked one alike.
 */
export function WorkspaceLine({
  project,
  worktreeId,
  onOpenTerminal,
}: {
  project: Project;
  /** The worktree the thread works in, or null for Local. */
  worktreeId: string | null;
  onOpenTerminal?: () => void;
}) {
  const [currentBranch, setCurrentBranch] = useState<string | null>(null);

  // Local's branch can change outside the app, so it's read again when the window comes back into focus.
  useEffect(() => {
    if (worktreeId) return;
    let live = true;
    const load = () =>
      host
        .getWorktreeStatus(project.id)
        .then(s => live && setCurrentBranch(s.git ? s.branch : null))
        .catch(() => live && setCurrentBranch(null));

    load();
    window.addEventListener('focus', load);

    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [project.id, worktreeId]);

  const worktree = worktreeId
    ? project.worktrees.find(w => w.id === worktreeId)
    : undefined;

  const branch = worktree
    ? [...new Set(worktree.repos.map(r => r.branch))].join(', ')
    : worktreeId
      ? null
      : currentBranch;

  const where = worktree
    ? `${worktree.name}, on ${branch}`
    : `Local, on ${branch}`;

  return (
    <div className="flex items-center gap-3 pr-1 pl-3 text-[12px] text-muted-soft">
      <p className="flex min-w-0 flex-1 flex-wrap gap-3">
        {project.sources.map(a => (
          <span
            key={a.id}
            className="inline-flex items-center gap-[5px]"
            title={a.problem ?? sourceDetail(a)}
          >
            <SourceIcon kind={a.kind} size={11} />
            {a.name}
          </span>
        ))}
        {branch && (
          <span
            className="inline-flex items-center gap-[5px]"
            title={worktree ? `Worktree ${where}` : where}
          >
            <GitBranchIcon size={11} />
            {branch}
            <span className="opacity-70">
              ({worktree ? worktree.name : 'Local'})
            </span>
          </span>
        )}
      </p>
      {onOpenTerminal && (
        <Button
          variant="ghost"
          size="icon-sm"
          // Pulled in vertically so the bigger button doesn't make the line taller.
          className="-my-1.5 shrink-0 rounded-full text-muted-soft hover:text-ink"
          title={
            branch
              ? `Open a terminal on ${worktree ? `${worktree.name}, ` : ''}${branch} (⌃\`)`
              : 'Open a terminal (⌃`)'
          }
          onClick={onOpenTerminal}
        >
          <TerminalIcon size={16} />
        </Button>
      )}
    </div>
  );
}
