import type {Placement, Project} from '@n8n-loop/protocol/host-api/types';
import {CloudIcon, GitBranchIcon, GitForkIcon, LaptopIcon} from 'lucide-react';
import {type ReactNode, useEffect, useState} from 'react';

import {CostTag} from '@/components/cost-tag';
import {TerminalIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {SourceIcon, sourceDetail} from '@/features/projects';
import {host} from '@/lib/host';

/**
 * The quiet line under the composer: the folders the thread works in and the branch, on the left, and the thread's
 * cost and a button that opens a terminal there, on the right. Shown under a new thread's composer and the docked one alike.
 */
export function WorkspaceLine({
  project,
  worktreeId,
  placement = 'local',
  placements,
  onPlacement,
  onOpenTerminal,
  cost,
  onShowCost,
  who,
}: {
  /** Said instead of the folders and branch, e.g. which bot the message goes to and what it works with. */
  who?: ReactNode;
  project: Project;
  /** The worktree the thread works in, or null for Local. */
  worktreeId: string | null;
  placement?: Placement;
  /** Where the thread could run instead; given only while it can still change, i.e. before it starts. */
  placements?: Placement[];
  onPlacement?: (placement: Placement) => void;
  onOpenTerminal?: () => void;
  /** What the thread has cost so far in USD; hidden when absent. */
  cost?: number;
  /** Opens the cost breakdown, from the thread cost. */
  onShowCost?: () => void;
}) {
  const [currentBranch, setCurrentBranch] = useState<string | null>(null);
  const cloud = placement === 'cloud';

  // Local's branch can change outside the app, so it's read again when the window comes back into focus.
  useEffect(() => {
    if (worktreeId || cloud) return;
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
  }, [project.id, worktreeId, cloud]);

  const worktree = worktreeId
    ? project.worktrees.find(w => w.id === worktreeId)
    : undefined;

  const branch = cloud
    ? null
    : worktree
      ? [...new Set(worktree.repos.map(r => r.branch))].join(', ')
      : worktreeId
        ? null
        : currentBranch;

  // The branch a worktree was made from, which it's measured and merged against.
  const base = worktree
    ? [
        ...new Set(
          worktree.repos.flatMap(r => (r.baseBranch ? [r.baseBranch] : [])),
        ),
      ].join(', ') || null
    : null;

  const canSwitch = !!onPlacement && (placements?.length ?? 0) > 1;

  const where = worktree
    ? `${worktree.name}, on ${branch}${base ? `, made from ${base}` : ''}`
    : `Local, on ${branch}`;

  return (
    <div className="flex items-center gap-3 pr-1 pl-3 text-[12px] text-muted-soft">
      <p className="flex min-w-0 flex-1 flex-wrap gap-3">
        {who}
        {!who &&
          project.sources.map(a => (
            <span
              key={a.id}
              className="inline-flex items-center gap-[5px]"
              title={a.problem ?? sourceDetail(a)}
            >
              <SourceIcon kind={a.kind} size={11} />
              {a.name}
            </span>
          ))}
        {!who && branch && (
          <span
            className="inline-flex items-center gap-[5px]"
            title={worktree ? `Worktree ${where}` : where}
          >
            {/* A worktree's icon, as on its row in the sidebar. */}
            {worktree ? <GitForkIcon size={11} /> : <GitBranchIcon size={11} />}
            {branch}
            {worktree ? (
              base && (
                <span className="inline-flex items-center gap-[5px] dark:opacity-70">
                  (from
                  <GitBranchIcon size={11} />
                  {base})
                </span>
              )
            ) : (
              <span className="dark:opacity-70">(Local)</span>
            )}
          </span>
        )}
        {!who && (cloud || canSwitch) && (
          <PlacementSwitch placement={placement} />
        )}
      </p>
      {cost !== undefined && (
        <CostTag
          usd={cost}
          className="shrink-0 text-muted-soft"
          onClick={onShowCost}
        >
          Thread cost so far
        </CostTag>
      )}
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

/** Shows where the thread runs. Moving a thread to a cloud sandbox is coming soon, so a blank thread can't switch yet. */
function PlacementSwitch({placement}: {placement: Placement}) {
  const cloud = placement === 'cloud';
  const Icon = cloud ? CloudIcon : LaptopIcon;
  const label = cloud ? 'Cloud sandbox' : 'This computer';
  const content = (
    <>
      <Icon size={11} />
      {label}
    </>
  );

  if (cloud)
    return (
      <span
        className="inline-flex items-center gap-[5px]"
        title="Runs in its own cloud sandbox"
      >
        {content}
      </span>
    );

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex cursor-not-allowed items-center gap-[5px] opacity-60" />
        }
      >
        {content}
      </TooltipTrigger>
      <TooltipContent>Cloud sandboxes are coming soon</TooltipContent>
    </Tooltip>
  );
}
