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
import {ThreadStatusMark} from './thread-row';

/** How many threads the Recent section shows. */
const RECENT = 6;

/** Whether ThreadStatusMark draws anything for the thread; when it doesn't, the row shows its age instead. */
const hasMark = (t: ThreadSummary) =>
  t.status === 'running' || t.status === 'waiting' || t.interrupted || t.unread;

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
  return (
    <li>
      <SidebarRow active={active}>
        <SidebarRowMain
          className="gap-2"
          title={project ? `${thread.title} · ${project.name}` : thread.title}
          onClick={() => {
            onOpen?.();
            void host.openThread(thread.id);
          }}
        >
          <span className="flex w-4 shrink-0 justify-center">
            <ProjectGlyph icon={project?.icon} size={14} />
          </span>
          <SidebarLabel
            className={cn(thread.unread && !active && 'font-medium text-ink')}
          >
            {thread.title}
          </SidebarLabel>
          {hasMark(thread) ? (
            // Centred in the same 16px column as the other rows' marks, so they line up down the sidebar.
            <span className="flex w-4 shrink-0 justify-center">
              <ThreadStatusMark thread={thread} />
            </span>
          ) : (
            <SidebarMeta>{relativeTime(thread.updatedAt)}</SidebarMeta>
          )}
        </SidebarRowMain>
        <SidebarRowActions>
          <SidebarAction
            onClick={() => void host.archiveThreads([thread.id], true)}
            title="Archive"
            aria-label="Archive thread"
          >
            <ArchiveIcon size={12} />
          </SidebarAction>
        </SidebarRowActions>
      </SidebarRow>
    </li>
  );
}
