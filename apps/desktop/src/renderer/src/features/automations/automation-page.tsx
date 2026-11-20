import type {ModelSummary} from '@n8n-loop/protocol';
import {
  type Automation,
  type AutomationRun,
  describeSchedule,
} from '@n8n-loop/protocol/host-api/automations';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {PlayIcon, SparklesIcon, WrenchIcon} from 'lucide-react';

import {EmptyState} from '@/components/empty-state';
import {
  ChevronRightIcon,
  MoreIcon,
  PencilIcon,
  SpinnerIcon,
  TrashIcon,
} from '@/components/icons';
import {InfoHint} from '@/components/info-hint';
import {
  ItemDetail,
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
} from '@/components/settings-group';
import {StatusDot} from '@/components/status-dot';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Switch} from '@/components/ui/switch';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {usePage} from '@/components/use-page';
import {cn} from '@/lib/utils';

import {Meta, ProjectMeta, RunBadge, ServerStack} from './parts';
import {
  duration,
  modelName,
  policyOf,
  RUN_STATE,
  runLine,
  runState,
  upcoming,
  when,
} from './run-format';

const RUNS_PER_PAGE = 10;

/** One automation: its instructions and settings, Run now, and its past runs, each a thread to open. */
export function AutomationPage({
  automation: a,
  runs,
  threads,
  project,
  models,
  defaultModelId,
  onBack,
  onEdit,
  onToggle,
  onRunNow,
  onDelete,
  onOpenThread,
}: {
  automation: Automation;
  /** This automation's runs, newest first. */
  runs: readonly AutomationRun[];
  threads: readonly ThreadSummary[];
  project: Project | undefined;
  models: readonly ModelSummary[];
  defaultModelId: string | null;
  onBack: () => void;
  onEdit: () => void;
  onToggle: (enabled: boolean) => void;
  onRunNow: () => void;
  onDelete: () => void;
  onOpenThread: (threadId: string) => void;
}) {
  const policy = policyOf(a.policy);
  const rows = runs.map(run => {
    const thread = run.threadId
      ? threads.find(t => t.id === run.threadId)
      : undefined;

    return {run, thread, state: runState(run, thread)};
  });

  const busy = rows[0]?.state === 'running';
  const {visible, pager} = usePage(rows, RUNS_PER_PAGE);

  return (
    <Page wide>
      <PageBody>
        <SettingsHeader
          onBack={onBack}
          title={a.name}
          description={
            a.enabled && a.nextRunAt
              ? `${describeSchedule(a.schedule)} · next ${upcoming(a.nextRunAt)}`
              : 'Paused'
          }
        >
          <label className="flex items-center gap-2 type-small text-muted-ink">
            On schedule
            <Switch checked={a.enabled} onCheckedChange={onToggle} />
          </label>
          <Tooltip>
            <TooltipTrigger
              render={
                // Stays clickable while a run is going: Run now then offers to run again alongside it.
                <Button
                  variant="outline"
                  size="icon"
                  className="cursor-pointer"
                  aria-label="Run now"
                  onClick={onRunNow}
                />
              }
            >
              {busy ? (
                <SpinnerIcon size={15} className="animate-spin" />
              ) : (
                <PlayIcon size={15} />
              )}
            </TooltipTrigger>
            <TooltipContent>
              {busy ? 'Running… click to run again' : 'Run now'}
            </TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon" aria-label="More" />}
            >
              <MoreIcon size={15} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuItem onClick={onEdit}>
                <PencilIcon size={13} />
                Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <TrashIcon size={13} />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SettingsHeader>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>Instructions</SettingsGroupTitle>
            <span className="flex-1" />
            <Button variant="ghost" size="xs" onClick={onEdit}>
              <PencilIcon size={12} />
              Edit
            </Button>
          </SettingsGroupHead>
          <SettingsCard>
            <ItemRow>
              <p className="type-body whitespace-pre-wrap text-pretty text-body-strong">
                {a.prompt}
              </p>
            </ItemRow>
            <ItemRow className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
              <Meta icon={<SparklesIcon size={12} />}>
                {modelName(models, a.modelId, defaultModelId)}
              </Meta>
              <Meta icon={<policy.icon size={12} />}>{policy.label}</Meta>
              <ProjectMeta project={project} />
              <span className="flex items-center gap-1.5">
                <WrenchIcon size={12} className="text-muted-soft" />
                <ServerStack names={a.mcpServers} />
              </span>
            </ItemRow>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle className="flex items-center gap-1">
              Runs
              <InfoHint size={12}>
                Each run is a thread you can open and continue
              </InfoHint>
            </SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {rows.length === 0 && (
              <EmptyState
                title="No runs yet"
                detail={
                  a.enabled && a.nextRunAt
                    ? `The first is ${upcoming(a.nextRunAt)}, or press Run now.`
                    : 'Press Run now to try it.'
                }
              />
            )}
            {visible.map(({run, thread, state}) => {
              const opens = thread !== undefined;

              return (
                <ItemRow
                  key={run.id}
                  role={opens ? 'button' : undefined}
                  tabIndex={opens ? 0 : undefined}
                  onClick={() => thread && onOpenThread(thread.id)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && thread) onOpenThread(thread.id);
                  }}
                  className={cn('group', opens && 'cursor-pointer')}
                >
                  <ItemMain>
                    <StatusDot
                      tone={RUN_STATE[state].tone}
                      pulse={state === 'running'}
                    />
                    <ItemText>
                      <ItemName className="font-medium">
                        {when(run.startedAt)}
                        {run.manual && (
                          <span className="font-normal text-muted-soft">
                            {' '}
                            · Run now
                          </span>
                        )}
                      </ItemName>
                      <ItemDetail>{runLine(run, state)}</ItemDetail>
                    </ItemText>
                    <RunBadge state={state} />
                    {run.finishedAt !== null && (
                      <span className="shrink-0 type-caption text-muted-soft tabular-nums">
                        {duration(run.finishedAt - run.startedAt)}
                      </span>
                    )}
                    {opens && (
                      <ChevronRightIcon
                        size={12}
                        className="shrink-0 text-muted-soft opacity-0 group-hover:opacity-100"
                      />
                    )}
                  </ItemMain>
                </ItemRow>
              );
            })}
          </SettingsCard>
          <Pager {...pager} always />
        </SettingsGroup>
      </PageBody>
    </Page>
  );
}
