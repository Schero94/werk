import {
  type Automation,
  type AutomationsView,
  runNumber,
} from '@n8n-loop/protocol/host-api/automations';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon, ArchiveRestoreIcon, LayoutListIcon} from 'lucide-react';
import {type ReactNode, useMemo} from 'react';

import {PlusIcon} from '@/components/icons';
import {StatusDot} from '@/components/status-dot';
import {useFeatureFlag} from '@/features/feature-flags';
import {ProjectGlyph} from '@/features/projects';
import {
  SidebarAction,
  SidebarLabel,
  SidebarMeta,
  SidebarNav,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
  ThreadStatusMark,
} from '@/features/sidebar';
import {archiveThreads} from '@/lib/archive';
import {cn} from '@/lib/utils';

import type {HubView} from './hub-view';
import {RUN_STATE, runState, shortWhen} from './run-format';

/** How many of the open automation's runs show under it; the rest are on its page. */
const RUNS_SHOWN = 5;

/**
 * The Automations column: New automation, the overview, then every automation, scheduled before paused. The one in view
 * (its page, its editor, or one of its runs' threads) opens up to show its latest runs.
 */
export function AutomationsNav({
  view,
  projects,
  threads,
  hub,
  runThreadId,
  onHub,
  onOpenRun,
}: {
  view: AutomationsView | null;
  /** For each automation's project icon. */
  projects: readonly Project[];
  threads: readonly ThreadSummary[];
  /** The Automations page in front, if one is. */
  hub: HubView | null;
  /** The run thread open in place of a page, if one is. */
  runThreadId: string | null;
  onHub: (next: HubView) => void;
  onOpenRun: (threadId: string) => void;
}): ReactNode {
  const botsOn = useFeatureFlag('bots');
  const threadById = useMemo(
    () => new Map(threads.map(t => [t.id, t])),
    [threads],
  );

  const automations = view?.automations ?? [];
  const runs = view?.runs ?? [];
  const runThread = runThreadId ? threadById.get(runThreadId) : undefined;

  const selectedId =
    hub?.page === 'automation' || hub?.page === 'edit'
      ? hub.id
      : (runThread?.automationId ?? null);

  const scheduled = automations.filter(a => a.enabled);
  const paused = automations.filter(a => !a.enabled);

  const row = (a: Automation) => {
    const open = a.id === selectedId;
    // Newest first, as the host keeps them; a run that never started a thread has nothing to open.
    const own = runs.flatMap(r =>
      r.automationId === a.id && r.threadId
        ? [{...r, threadId: r.threadId}]
        : [],
    );

    const latest = own[0] ? threadById.get(own[0].threadId) : undefined;
    const project = projects.find(p => p.id === a.projectId);

    return (
      <li key={a.id}>
        <SidebarRow active={open && !runThread}>
          <SidebarRowMain
            onClick={() => onHub({page: 'automation', id: a.id})}
            aria-current={open && !runThread ? 'page' : undefined}
            title={project ? `${a.name}\n${project.name}` : a.name}
          >
            <span className={cn('flex shrink-0', !a.enabled && 'opacity-60')}>
              <ProjectGlyph icon={project?.icon} size={14} />
            </span>
            <SidebarLabel className={cn(!a.enabled && 'text-muted-ink')}>
              {a.name}
            </SidebarLabel>
            {latest && (
              <span className="flex w-4 shrink-0 justify-center">
                <ThreadStatusMark thread={latest} />
              </span>
            )}
          </SidebarRowMain>
        </SidebarRow>
        {open && own.length > 0 && (
          <ul className="mt-px flex flex-col gap-px">
            {own.slice(0, RUNS_SHOWN).map(r => {
              const thread = threadById.get(r.threadId);
              const state = runState(r, thread);
              const active = r.threadId === runThreadId;
              // Archived runs stay in the automation's history (the Inbox archives them once read), muted, and can come back.
              const archived = Boolean(thread?.archivedAt);

              return (
                <li key={r.id}>
                  <SidebarRow active={active}>
                    <SidebarRowMain
                      className="pl-7"
                      onClick={() => onOpenRun(r.threadId)}
                      aria-current={active ? 'page' : undefined}
                      title={RUN_STATE[state].label}
                    >
                      <StatusDot
                        tone={RUN_STATE[state].tone}
                        pulse={state === 'running'}
                      />
                      <SidebarLabel
                        className={cn(archived && 'text-muted-ink')}
                      >
                        Run {runNumber(runs, a.id, r.threadId) ?? ''}
                      </SidebarLabel>
                    </SidebarRowMain>
                    {/* On hover the archive action shows; the time stays in view beside it, as on thread rows. */}
                    <SidebarRowActions inline className="mr-0">
                      <SidebarAction
                        onClick={() =>
                          void archiveThreads([r.threadId], !archived)
                        }
                        title={archived ? 'Unarchive' : 'Archive'}
                        aria-label={archived ? 'Unarchive run' : 'Archive run'}
                      >
                        {archived ? (
                          <ArchiveRestoreIcon size={12} />
                        ) : (
                          <ArchiveIcon size={12} />
                        )}
                      </SidebarAction>
                    </SidebarRowActions>
                    <SidebarMeta className="pr-2 pl-1">
                      {shortWhen(r.startedAt)}
                    </SidebarMeta>
                  </SidebarRow>
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      <SidebarTop title="Automations" />
      <div className="shrink-0 px-2 pt-0.5 pb-2">
        <SidebarNav
          active={hub?.page === 'edit' && hub.id === null}
          onClick={() => onHub({page: 'edit', id: null})}
        >
          <PlusIcon size={14} />
          {/* With Bots on, new ones are bots (see openHub). */}
          {botsOn ? 'New bot' : 'New automation'}
        </SidebarNav>
      </div>
      <SidebarScroll>
        <div className="flex flex-col gap-0.5">
          <SidebarNav
            active={hub?.page === 'automations'}
            aria-current={hub?.page === 'automations' ? 'page' : undefined}
            onClick={() => onHub({page: 'automations'})}
          >
            <LayoutListIcon size={14} />
            <span className="min-w-0 flex-1 truncate">All automations</span>
            {automations.length > 0 && (
              <SidebarMeta>{automations.length}</SidebarMeta>
            )}
          </SidebarNav>
        </div>

        {scheduled.length > 0 && (
          <>
            <SidebarSection className="mt-5">Scheduled</SidebarSection>
            <ul className="flex flex-col gap-px">{scheduled.map(row)}</ul>
          </>
        )}
        {paused.length > 0 && (
          <>
            <SidebarSection className="mt-5">Paused</SidebarSection>
            <ul className="flex flex-col gap-px">{paused.map(row)}</ul>
          </>
        )}
        {view && automations.length === 0 && (
          <p className="mt-3 px-2 py-1 type-small text-muted-ink">
            Your automations will show up here.
          </p>
        )}
      </SidebarScroll>
    </>
  );
}
