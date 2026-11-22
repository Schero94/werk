import type {BotEarlierRun} from '@n8n-loop/protocol/host-api/bots';
import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';

import {ChevronRightIcon} from '@/components/icons';
import {
  ItemDetail,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Pager} from '@/components/pager';
import {SettingsCard} from '@/components/settings-group';
import {StatusDot} from '@/components/status-dot';
import {usePage} from '@/components/use-page';
import {RunBadge} from '@/features/automations/parts';
import {
  RUN_STATE,
  type RunState,
  when,
} from '@/features/automations/run-format';
import {cn} from '@/lib/utils';

const PER_PAGE = 10;

/** Where a run stands: its thread knows when a reply restarted it; otherwise how it ended. */
function stateOf(
  run: BotEarlierRun,
  thread: ThreadSummary | undefined,
): RunState {
  if (thread?.status === 'waiting') return 'waiting';
  if (thread?.status === 'running') return 'running';

  switch (run.outcome) {
    case 'done':
    case 'stopped':
    case 'skipped':
      return run.outcome;
    case null:
      return 'stopped';
    default:
      return 'failed';
  }
}

/**
 * The runs of the automation a bot took over, as the automation's page listed them: each still a thread in its old
 * project, to open.
 */
export function BotEarlierRuns({
  runs,
  threads,
  onOpenThread,
}: {
  runs: readonly BotEarlierRun[];
  threads: readonly ThreadSummary[];
  onOpenThread: (id: string) => void;
}) {
  const rows = runs.map(run => {
    const thread = threads.find(t => t.id === run.threadId);

    return {run, thread, state: stateOf(run, thread)};
  });

  const {visible, pager} = usePage(rows, PER_PAGE);

  return (
    <>
      <SettingsCard>
        {visible.map(({run, thread, state}) => {
          // A thread deleted since can't open.
          const opens = thread !== undefined;

          return (
            <ItemRow
              key={run.threadId}
              role={opens ? 'button' : undefined}
              tabIndex={opens ? 0 : undefined}
              onClick={() => opens && onOpenThread(run.threadId)}
              onKeyDown={e => {
                if (e.key === 'Enter' && opens) onOpenThread(run.threadId);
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
                  </ItemName>
                  <ItemDetail>
                    {run.summary ?? RUN_STATE[state].label}
                  </ItemDetail>
                </ItemText>
                <RunBadge state={state} />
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
      <Pager {...pager} />
    </>
  );
}
