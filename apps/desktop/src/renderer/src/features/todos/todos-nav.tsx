import {SourceIcon} from '@/components/source-icons';
import {SidebarNav, SidebarSection} from '@/features/sidebar/sidebar-parts';

import type {TodosState} from './use-todos';

export function TodosNav({todos}: {todos: TodosState}) {
  const {snapshot, view, setView, todayCount, allCount, setSourcesOpen} = todos;
  const tasks = snapshot?.tasks ?? [];
  const sources = snapshot?.sources ?? [];

  const visibleSources = sources.filter(
    s => s.id !== 'local' && s.connected && s.config.enabled,
  );

  const countForSource = (id: string) =>
    tasks.filter(t => t.source === id && !t.completed && !t.dismissed).length;

  return (
    <div className="flex flex-col gap-3 px-2 py-2">
      <div className="flex flex-col gap-0.5">
        <SidebarSection>Tasks</SidebarSection>
        <SidebarNav
          active={view === 'today'}
          onClick={() => setView('today')}
          className="justify-between"
        >
          <span className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <circle
                cx="8"
                cy="8"
                r="5.5"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M8 5v3.2l2.2 1.3"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            Today
          </span>
          {todayCount > 0 && (
            <span className="text-[11px] tabular-nums text-muted-soft">
              {todayCount}
            </span>
          )}
        </SidebarNav>

        <SidebarNav
          active={view === 'all'}
          onClick={() => setView('all')}
          className="justify-between"
        >
          <span className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M3 4.5h10M3 8h10M3 11.5h6.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            All
          </span>
          {allCount > 0 && (
            <span className="text-[11px] tabular-nums text-muted-soft">
              {allCount}
            </span>
          )}
        </SidebarNav>
      </div>

      <div className="flex flex-col gap-0.5">
        <SidebarSection>Sources</SidebarSection>
        {visibleSources.map(src => {
          const count = countForSource(src.id);
          const key = `source:${src.id}` as const;

          return (
            <SidebarNav
              key={src.id}
              active={view === key}
              onClick={() => setView(key)}
              className="justify-between"
            >
              <span className="flex min-w-0 items-center gap-2">
                <SourceIcon source={src.id} size={14} className="shrink-0" />
                <span className="truncate">{src.label}</span>
                {src.connectionState === 'needs-auth' && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                    title="Needs sign-in"
                  />
                )}
              </span>
              {count > 0 && (
                <span className="text-[11px] tabular-nums text-muted-soft">
                  {count}
                </span>
              )}
            </SidebarNav>
          );
        })}

        <SidebarNav
          onClick={() => setSourcesOpen(true)}
          className="mt-1 text-muted-ink hover:text-ink"
        >
          <span className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 3.5v9M3.5 8h9"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            Manage sources
          </span>
        </SidebarNav>
      </div>
    </div>
  );
}
