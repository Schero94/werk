import type {Project, WorkspaceGroup} from '@n8n-werk/protocol/host-api/types';
import {
  ChevronDownIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GitBranchPlusIcon,
  InfoIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {MoreIcon} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {DeleteProject} from '@/features/workspace-groups/delete-project';
import {openGroupPage, selectGroup} from '@/features/workspace-groups/state';
import {cn} from '@/lib/utils';

import {requestNewWorktree} from './new-worktree-request';
import type {groupPlaces} from './project-places';
import {SidebarAction} from './sidebar-parts';

export type FolderSection = {group: WorkspaceGroup} & ReturnType<
  typeof groupPlaces
>;

export function ProjectFolder({
  project,
  section,
  active,
  open,
  onToggle,
  onReveal,
  canCreate,
  creating,
  children,
}: {
  project: Project;
  section: FolderSection;
  active: boolean;
  open: boolean;
  onToggle: () => void;
  onReveal: () => void;
  canCreate: boolean;
  creating: boolean;
  children: ReactNode;
}): ReactNode {
  const [deleting, setDeleting] = useState(false);
  const {group, visibleWorktrees, visibleThreads} = section;
  const count = visibleWorktrees.length;

  const details = () => {
    onReveal();
    selectGroup(project.id, group.id);
    openGroupPage(project.id);
  };

  const add = () => {
    onReveal();
    requestNewWorktree(project.id, group);
  };

  const Folder = open ? FolderOpenIcon : FolderIcon;

  return (
    <section data-project-group={group.id} className="rounded-md">
      <div
        className={cn(
          'group/head flex items-center gap-0.5 pr-1 rounded-md hover:bg-floor-hover h-7',
          active && 'bg-floor-hover',
        )}
      >
        <button
          type="button"
          aria-label={(open ? 'Collapse ' : 'Expand ') + group.name}
          aria-expanded={open}
          onClick={onToggle}
          className="pl-1.5 pr-1 h-full cursor-pointer text-muted-soft hover:text-ink"
        >
          <ChevronDownIcon
            className={cn('shrink-0', !open && '-rotate-90')}
            size={13}
          />
        </button>
        <button
          type="button"
          onClick={details}
          className="flex flex-1 items-center min-w-0 h-full gap-1.5 type-small font-medium text-body-strong hover:text-ink cursor-pointer"
        >
          <Folder className="shrink-0" size={14} />
          <span className="truncate">{group.name}</span>
          <span
            title={count + (count === 1 ? ' worktree' : ' worktrees')}
            className="text-muted-soft font-normal tabular-nums type-caption"
          >
            {count}
          </span>
          {!open && visibleThreads.some(t => t.unread) && (
            <span
              aria-label="Unread threads"
              className="size-1.5 shrink-0 rounded-full bg-unread"
            />
          )}
        </button>
        {canCreate && (
          <SidebarAction
            title="New worktree"
            aria-label={'New worktree in ' + group.name}
            className="opacity-0 group-hover/head:opacity-100 focus:opacity-100"
            onClick={add}
          >
            <PlusIcon size={14} />
          </SidebarAction>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarAction
                aria-label={'Actions for ' + group.name}
                title="Project actions"
              />
            }
          >
            <MoreIcon size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={details}>
              <InfoIcon size={13} />
              Project details
            </DropdownMenuItem>
            {canCreate && (
              <DropdownMenuItem onClick={add}>
                <GitBranchPlusIcon size={13} />
                New worktree…
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => openGroupPage(project.id, true)}>
              <FolderPlusIcon size={13} />
              New project
            </DropdownMenuItem>
            {group.id !== 'default' && (
              <DropdownMenuItem onClick={() => setDeleting(true)}>
                <Trash2Icon size={13} />
                Delete project
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        data-project-contents
        hidden={!open}
        className="ml-3 border-l border-hairline-soft pl-1"
      >
        {count === 0 && group.id !== 'default' && !creating && canCreate && (
          <button
            type="button"
            onClick={add}
            className="w-full py-2 type-caption text-muted-soft hover:text-ink cursor-pointer"
          >
            Drop a worktree or create one
          </button>
        )}
        {children}
      </div>
      {deleting && (
        <DeleteProject
          projectId={project.id}
          groupId={group.id}
          onClose={() => setDeleting(false)}
        />
      )}
    </section>
  );
}
