import {
  type Automation,
  type AutomationsView,
  describeSchedule,
} from '@n8n-loop/protocol/host-api/automations';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';
import {BotIcon, CalendarClockIcon, ClockIcon} from 'lucide-react';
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
import {Pager} from '@/components/pager';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {StatusDot} from '@/components/status-dot';
import {Button} from '@/components/ui/button';
import {Switch} from '@/components/ui/switch';
import {usePage} from '@/components/use-page';
import {ProjectGlyph} from '@/features/projects';
import {cn} from '@/lib/utils';

import {Meta, ProjectMeta, ServerStack} from './parts';
import {RUN_STATE, runState, upcoming} from './run-format';

const PAGE_SIZE = 10;

/** Every automation, with its schedule, project, servers and last run, a page at a time. */
export function AutomationsPage({
  view,
  workspace,
  onOpen,
  onNew,
  onToggle,
  onMove,
}: {
  view: AutomationsView | null;
  workspace: Workspace;
  onOpen: (id: string) => void;
  /** A new automation, from an idea in IDEAS when given. */
  onNew: (idea?: number) => void;
  onToggle: (a: Automation, enabled: boolean) => void;
  /**
   * Turns every automation into a bot. Set while Bots is on: automations are on their way out, so the page offers the
   * move and stops offering new ones.
   */
  onMove?: () => Promise<void>;
}) {
  const [moving, setMoving] = useState(false);
  const [filter, setFilter] = useState('all');
  const projects = workspace.projects;
  const automations = view?.automations ?? [];
  const shown = automations.filter(
    a => filter === 'all' || a.projectId === filter,
  );

  const {visible, pager, reset} = usePage(shown, PAGE_SIZE);

  const projectOf = (id: string) => projects.find(p => p.id === id);

  return (
    <Page wide>
      <PageBody>
        <SettingsHeader
          title="Automations"
          description="An agent that runs on a schedule. Each run is a regular thread in its project, with your models and MCP servers."
        >
          {!onMove && (
            <Button size="sm" onClick={() => onNew()}>
              <PlusIcon size={13} /> New
            </Button>
          )}
        </SettingsHeader>

        {onMove && automations.length > 0 && (
          <SettingsCard>
            <SettingsRow
              icon={<BotIcon size={16} className="text-muted-ink" />}
              title="Automations are becoming bots"
              description={`Each one becomes a bot with its prompt as a routine on the same schedule, working in the same project's folders. It answers in one conversation instead of a new thread per run. Past runs stay in their projects and are listed on the bot's page. New automations can't be made while Bots is on.`}
            >
              <Button
                size="sm"
                disabled={moving}
                onClick={() => {
                  setMoving(true);
                  void onMove().finally(() => setMoving(false));
                }}
              >
                {moving
                  ? 'Moving…'
                  : `Move ${automations.length === 1 ? 'it' : `all ${automations.length}`} to Bots`}
              </Button>
            </SettingsRow>
          </SettingsCard>
        )}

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
              onValueChange={v => {
                setFilter(v);
                reset();
              }}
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
            {visible.map(a => {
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
                detail="Make one with New."
              />
            )}
          </SettingsCard>
          <Pager {...pager} />
        </SettingsGroup>
      </PageBody>
    </Page>
  );
}
