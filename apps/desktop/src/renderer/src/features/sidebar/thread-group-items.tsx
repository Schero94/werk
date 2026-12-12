import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {GitBranchIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {ChevronDownIcon, SpinnerIcon} from '@/components/icons';
import {cn} from '@/lib/utils';

import {ProjectThreadRow} from './project-thread-row';
import {
  externalWorktreeChildren,
  type ThreadGroup,
  useHighlightedParent,
  useThreadGroupExpanded,
} from './thread-groups';
import {NEED_DOT, sideNeed} from './thread-needs';

const SUB_GUIDE = 'ml-[15px] mt-0.5 mb-1 border-l border-hairline-soft pl-1';

function GroupNeedDot({threads}: {threads: ThreadSummary[]}): ReactNode {
  const need = sideNeed(threads);
  if (!need) return null;

  if (threads.some(t => t.status === 'waiting')) {
    return (
      <span
        className={cn('shrink-0', NEED_DOT.waiting)}
        title="A sub-thread needs approval"
      />
    );
  }

  if (threads.some(t => t.status === 'running')) {
    return <SpinnerIcon size={11} className="shrink-0 text-muted-ink" />;
  }

  return <span className={cn('shrink-0', need.dot)} title={need.label} />;
}

function ThreadGroupItem({
  project,
  group,
  projectThreads,
  activeThreadId,
  onOpenThread,
}: {
  project: Project;
  group: ThreadGroup;
  projectThreads?: readonly ThreadSummary[];
  activeThreadId: string | null;
  onOpenThread?: () => void;
}): ReactNode {
  const {root, children} = group;
  const [expanded, toggle] = useThreadGroupExpanded(root.id);
  const [highlightedParentId, setHighlightedParentId] = useHighlightedParent();

  const externalKids = projectThreads
    ? externalWorktreeChildren(root, projectThreads)
    : [];

  const hasActiveChild =
    activeThreadId !== null && children.some(c => c.id === activeThreadId);

  const open = expanded || hasActiveChild;

  const wtWord = externalKids.length === 1 ? 'thread' : 'threads';
  const branchPill =
    externalKids.length > 0 ? (
      <button
        type="button"
        onClick={() =>
          setHighlightedParentId(
            highlightedParentId === root.id ? null : root.id,
          )
        }
        className={cn(
          'mr-0.5 inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-(--radius-xs) px-1.5 py-0.5 text-[10px] font-medium transition-colors',
          highlightedParentId === root.id
            ? 'bg-selected text-ink'
            : 'bg-floor-hover text-muted-ink hover:text-ink',
        )}
        title={`Started ${externalKids.length} ${wtWord} in other worktrees`}
        aria-label={`Highlight ${externalKids.length} spawned worktree ${wtWord}`}
      >
        <GroupNeedDot threads={externalKids} />
        <GitBranchIcon size={9} />
        <span>{externalKids.length}</span>
      </button>
    ) : null;

  if (children.length === 0) {
    return (
      <ProjectThreadRow
        project={project}
        thread={root}
        active={root.id === activeThreadId}
        trailing={branchPill}
        onOpen={onOpenThread}
      />
    );
  }

  return (
    <ProjectThreadRow
      project={project}
      thread={root}
      active={root.id === activeThreadId}
      onOpen={onOpenThread}
      prefix={
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            toggle();
          }}
          aria-expanded={open}
          aria-label={open ? 'Collapse sub-threads' : 'Expand sub-threads'}
          className="-ml-0.5 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-soft hover:bg-hairline-soft hover:text-ink"
        >
          <ChevronDownIcon
            size={10}
            className={cn(
              'transition-transform duration-150',
              !open && '-rotate-90',
            )}
          />
        </button>
      }
      trailing={
        <>
          {branchPill}
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            title={open ? 'Collapse sub-threads' : 'Expand sub-threads'}
            className="mr-0.5 inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-(--radius-xs) bg-floor-hover px-1.5 py-0.5 text-[10px] font-medium text-muted-ink hover:text-ink"
          >
            {!open && <GroupNeedDot threads={children} />}
            <span>{children.length}</span>
          </button>
        </>
      }
    >
      {open && (
        <div className={SUB_GUIDE}>
          <ul className="flex flex-col gap-px">
            {children.map(child => (
              <ProjectThreadRow
                key={child.id}
                project={project}
                thread={child}
                active={child.id === activeThreadId}
                onOpen={onOpenThread}
              />
            ))}
          </ul>
        </div>
      )}
    </ProjectThreadRow>
  );
}

/**
 * Renders grouped thread rows (`<li>` items) for a single place: standalone threads, same-place
 * collapsible parent trees, and quiet branch pills on parents that spawned other worktrees.
 */
export function ThreadGroupItems({
  project,
  groups,
  projectThreads,
  activeThreadId,
  onOpenThread,
}: {
  project: Project;
  groups: readonly ThreadGroup[];
  projectThreads?: readonly ThreadSummary[];
  activeThreadId: string | null;
  onOpenThread?: () => void;
}): ReactNode {
  return (
    <>
      {groups.map(group => (
        <ThreadGroupItem
          key={group.root.id}
          project={project}
          group={group}
          projectThreads={projectThreads}
          activeThreadId={activeThreadId}
          onOpenThread={onOpenThread}
        />
      ))}
    </>
  );
}
