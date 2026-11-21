import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon} from 'lucide-react';

import {ProjectGlyph} from '@/features/projects';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {
  SidebarAction,
  SidebarLabel,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
  SidebarSection,
} from './sidebar-parts';
import {hasMark} from './thread-needs';
import {ThreadStatusMark} from './thread-row';

/** How many threads the Recent section shows. */
const RECENT = 6;

/**
 * The most recently active threads across every project, above Projects, each with its project's icon so threads
 * from different projects (or with the same title) tell apart. `threads` are the live (unarchived) ones. An
 * automation's runs fold into its latest, so a daily automation can't push other threads out; earlier runs are in the
 * Inbox and on the automation's page.
 */
export function RecentThreads({
  threads,
  projectById,
  activeId,
  onOpenThread,
}: {
  threads: ThreadSummary[];
  projectById: Map<string, Project>;
  activeId: string | null;
  onOpenThread?: () => void;
}): React.JSX.Element | null {
  const automations = new Set<string>();
  const recent = [...threads]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter(t => {
      // An agent review is opened from its thread's Files view, never listed.
      if (t.reviewOf) return false;
      if (!t.automationId) return true;
      if (automations.has(t.automationId)) return false;
      automations.add(t.automationId);

      return true;
    })
    .slice(0, RECENT);

  if (recent.length === 0) return null;

  return (
    <section aria-label="Recent">
      <SidebarSection className="mt-4">Recent</SidebarSection>
      <ul className="flex flex-col gap-px">
        {recent.map(t => (
          <RecentRow
            key={t.id}
            thread={t}
            project={projectById.get(t.projectId)}
            active={t.id === activeId}
            onOpen={onOpenThread}
          />
        ))}
      </ul>
    </section>
  );
}

function RecentRow({
  thread,
  project,
  active,
  onOpen,
}: {
  thread: ThreadSummary;
  project: Project | undefined;
  active: boolean;
  onOpen?: () => void;
}) {
  const open = () => {
    onOpen?.();
    void host.openThread(thread.id);
  };

  return (
    <li>
      <SidebarRow active={active}>
        <SidebarRowMain
          className="gap-2 pr-1"
          title={project ? `${thread.title} · ${project.name}` : thread.title}
          onClick={open}
        >
          <span className="flex w-4 shrink-0 justify-center">
            <ProjectGlyph icon={project?.icon} size={14} />
          </span>
          <SidebarLabel
            className={cn(thread.unread && !active && 'font-medium text-ink')}
          >
            {thread.title}
          </SidebarLabel>
        </SidebarRowMain>
        <SidebarRowActions inline>
          <SidebarAction
            onClick={() => void host.archiveThreads([thread.id], true)}
            title="Archive"
            aria-label="Archive thread"
          >
            <ArchiveIcon size={12} />
          </SidebarAction>
        </SidebarRowActions>
        {/* After the actions, so the status mark or age stays in view on hover; a click on it opens the thread. A mark
            sits centred in a 16px column, 4px from the actions, like the project rows' dots, so they line up down the
            sidebar; an age, which has no column around it, keeps 8px. */}
        <span
          role="presentation"
          className={cn(
            'flex h-full shrink-0 cursor-pointer items-center pr-2',
            hasMark(thread) ? 'w-6 justify-center' : 'pl-1',
          )}
          onClick={open}
        >
          {hasMark(thread) ? (
            <ThreadStatusMark thread={thread} />
          ) : (
            <SidebarMeta>{relativeTime(thread.updatedAt)}</SidebarMeta>
          )}
        </span>
      </SidebarRow>
    </li>
  );
}
