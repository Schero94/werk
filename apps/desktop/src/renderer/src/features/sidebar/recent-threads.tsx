import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';

import {ProjectGlyph} from '@/features/projects';

import {SidebarSection} from './sidebar-parts';
import {ThreadListRow} from './thread-list-row';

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
        {recent.map(t => {
          const project = projectById.get(t.projectId);

          return (
            <ThreadListRow
              key={t.id}
              thread={t}
              active={t.id === activeId}
              icon={<ProjectGlyph icon={project?.icon} size={14} />}
              title={project ? `${t.title} · ${project.name}` : t.title}
              onOpen={onOpenThread}
            />
          );
        })}
      </ul>
    </section>
  );
}
