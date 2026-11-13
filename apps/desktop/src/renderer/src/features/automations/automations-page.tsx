import {
  type Automation,
  type AutomationsView,
  describeSchedule,
} from '@n8n-loop/protocol/host-api/automations';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';
import {CalendarClockIcon, ClockIcon, LightbulbIcon} from 'lucide-react';
import {useState} from 'react';

import {ChipSelect} from '@/components/chip-select';
import {EmptyState} from '@/components/empty-state';
import {PlusIcon} from '@/components/icons';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Page, PageBody} from '@/components/page';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
  SettingsHeader,
} from '@/components/settings-group';
import {StatusDot} from '@/components/status-dot';
import {Button} from '@/components/ui/button';
import {Switch} from '@/components/ui/switch';
import {ProjectGlyph} from '@/features/projects';
import {cn} from '@/lib/utils';

import {
  IDEAS,
  Meta,
  ProjectMeta,
  RUN_STATE,
  runState,
  ServerStack,
  upcoming,
} from './parts';

/** Every automation, with its schedule, project, servers and last run; ideas to start from below. */
export function AutomationsPage({
  view,
  workspace,
  onOpen,
  onNew,
  onToggle,
}: {
  view: AutomationsView | null;
  workspace: Workspace;
  onOpen: (id: string) => void;
  /** A new automation, from an idea in IDEAS when given. */
  onNew: (idea?: number) => void;
  onToggle: (a: Automation, enabled: boolean) => void;
}) {
  const [filter, setFilter] = useState('all');
  const projects = workspace.projects;
  const automations = view?.automations ?? [];
  const shown = automations.filter(
    a => filter === 'all' || a.projectId === filter,
  );

  const projectOf = (id: string) => projects.find(p => p.id === id);

  return (
    <Page wide>
      <PageBody>
        <SettingsHeader
          title="Automations"
          description="An agent that runs on a schedule. Each run is a regular thread in its project, with your models and MCP servers."
        >
          <Button onClick={() => onNew()}>
            <PlusIcon size={14} />
            New automation
          </Button>
        </SettingsHeader>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>
              {shown.length} automation{shown.length === 1 ? '' : 's'}
            </SettingsGroupTitle>
            <span className="flex-1" />
            <ChipSelect
              align="end"
              label={
                filter === 'all'
                  ? 'All projects'
                  : (projectOf(filter)?.name ?? 'All projects')
              }
              value={filter}
              onValueChange={setFilter}
              options={[
                {value: 'all', label: 'All projects'},
                ...projects.map(p => ({
                  value: p.id,
                  label: p.name,
                  icon: <ProjectGlyph icon={p.icon} size={13} />,
                })),
              ]}
            />
          </SettingsGroupHead>
          {/* The same rows as MCP servers and skills: ItemRow in a SettingsCard. */}
          <SettingsCard>
            {shown.map(a => {
              const last = view?.runs.find(r => r.automationId === a.id);
              const thread = last?.threadId
                ? workspace.threads.find(t => t.id === last.threadId)
                : undefined;

              const state = last ? runState(last, thread) : null;

              return (
                <ItemRow
                  key={a.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(a.id)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') onOpen(a.id);
                  }}
                  className="cursor-pointer"
                >
                  <ItemMain>
                    <ItemIcon className={cn(!a.enabled && 'opacity-50')}>
                      <CalendarClockIcon size={16} />
                    </ItemIcon>
                    <ItemText
                      className={cn('gap-1', !a.enabled && 'opacity-60')}
                    >
                      <ItemName>{a.name}</ItemName>
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Meta icon={<ClockIcon size={12} />}>
                          {describeSchedule(a.schedule)}
                        </Meta>
                        <ProjectMeta project={projectOf(a.projectId)} />
                        <ServerStack names={a.mcpServers} />
                      </span>
                    </ItemText>
                    <span className="flex shrink-0 flex-col items-end gap-1 text-right">
                      {state && (
                        <span className="flex items-center gap-1.5 type-caption text-body-strong">
                          <StatusDot
                            tone={RUN_STATE[state].tone}
                            pulse={state === 'running'}
                          />
                          {RUN_STATE[state].label}
                        </span>
                      )}
                      <ItemDetail>
                        {a.enabled && a.nextRunAt
                          ? `Next: ${upcoming(a.nextRunAt)}`
                          : 'Paused'}
                      </ItemDetail>
                    </span>
                    <span
                      onClick={e => e.stopPropagation()}
                      onKeyDown={e => e.stopPropagation()}
                    >
                      <Switch
                        checked={a.enabled}
                        onCheckedChange={on => onToggle(a, on)}
                        aria-label={`Run ${a.name} on schedule`}
                      />
                    </span>
                  </ItemMain>
                </ItemRow>
              );
            })}
            {shown.length === 0 && (
              <EmptyState
                title={view ? 'No automations here' : 'Loading…'}
                detail="Make one, or start from an idea below."
              />
            )}
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>Start from an idea</SettingsGroupTitle>
          </SettingsGroupHead>
          {/* Laid out like the Models tab's provider cards. */}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
            {IDEAS.map((idea, i) => (
              <button
                key={idea.name}
                type="button"
                onClick={() => onNew(i)}
                className="flex w-full cursor-pointer flex-col gap-3 rounded-(--radius-card) border border-hairline p-3.5 text-left transition-colors duration-(--duration-fast) hover:border-hairline-strong hover:bg-surface-soft focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ItemIcon className="size-8">
                  <LightbulbIcon size={14} />
                </ItemIcon>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate type-small font-medium text-ink">
                    {idea.name}
                  </span>
                  <span className="line-clamp-2 type-caption text-muted-ink">
                    {idea.prompt}
                  </span>
                  <span className="mt-1 type-caption text-muted-soft">
                    {describeSchedule(idea.schedule)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </SettingsGroup>
      </PageBody>
    </Page>
  );
}
