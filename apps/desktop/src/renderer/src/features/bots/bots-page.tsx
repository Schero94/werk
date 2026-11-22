import {describeSchedule} from '@n8n-loop/protocol/host-api/automations';
import type {Bot, BotInput, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';
import {ArrowUpIcon, ClockIcon} from 'lucide-react';
import {useState} from 'react';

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
import {Input} from '@/components/ui/input';
import {Meta, ServerStack} from '@/features/automations/parts';
import {upcoming} from '@/features/automations/run-format';
import {ProjectGlyph} from '@/features/projects';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

/** When the bot's next routine runs, if any is on. */
function nextRoutine(bot: Bot): number | null {
  const times = bot.routines
    .filter(r => r.enabled && r.nextRunAt !== null)
    .map(r => r.nextRunAt!);

  return times.length > 0 ? Math.min(...times) : null;
}

const EXAMPLES = [
  'Keep my receipts in Drive and tell me what I spent each month',
  'Brief me every weekday morning on my meetings and mail that needs me',
  'Watch Sentry and tell me when something new breaks',
];

/** One sentence about a job; Loop drafts the bot for it, shown on its form to look over before it's added. */
function Hire({onDrafted}: {onDrafted: (draft: BotInput) => void}) {
  const [need, setNeed] = useState('');
  const [busy, setBusy] = useState(false);

  const draft = async (text: string) => {
    if (!text.trim() || busy) return;
    setBusy(true);

    try {
      onDrafted(await host.draftBot(text));
    } catch (err) {
      notify(ipcErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>What do you need help with?</SettingsGroupTitle>
      </SettingsGroupHead>
      <form
        className="flex items-center gap-2"
        onSubmit={e => {
          e.preventDefault();
          void draft(need);
        }}
      >
        <Input
          value={need}
          onChange={e => setNeed(e.target.value)}
          placeholder="Describe a job, e.g. chase people who owe me a reply"
          aria-label="Describe a job"
          className="h-9 flex-1"
          disabled={busy}
        />
        <Button type="submit" size="sm" disabled={!need.trim() || busy}>
          {busy ? 'Setting it up…' : 'Set up'}
          {!busy && <ArrowUpIcon size={13} />}
        </Button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.map(x => (
          <Button
            key={x}
            variant="outline"
            size="xs"
            className="text-muted-ink"
            disabled={busy}
            onClick={() => {
              setNeed(x);
              void draft(x);
            }}
          >
            {x}
          </Button>
        ))}
      </div>
    </SettingsGroup>
  );
}

/** Every bot, with its job, apps, routines and what it's doing now. A row opens its conversation. */
export function BotsPage({
  view,
  workspace,
  onOpen,
  onEdit,
  onNew,
  onDrafted,
}: {
  view: BotsView | null;
  workspace: Workspace;
  onOpen: (bot: Bot) => void;
  onEdit: (id: string) => void;
  onNew: () => void;
  /** Opens a new bot's form filled in from what Loop proposed. */
  onDrafted: (draft: BotInput) => void;
}) {
  const bots = view?.bots ?? [];

  return (
    <Page wide>
      <PageBody>
        <SettingsHeader
          title="Bots"
          description="An agent with a name and one job. Each bot keeps one ongoing conversation, works through your connected apps, and can do things on its own on a schedule."
        >
          <Button size="sm" onClick={onNew}>
            <PlusIcon size={13} /> New
          </Button>
        </SettingsHeader>

        <Hire onDrafted={onDrafted} />

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>
              {bots.length} bot{bots.length === 1 ? '' : 's'}
            </SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {bots.map(b => {
              const thread = workspace.threads.find(t => t.id === b.threadId);
              const icon =
                b.icon ??
                workspace.projects.find(p => p.id === b.projectId)?.icon;

              const on = b.routines.filter(r => r.enabled);
              const next = nextRoutine(b);
              const state =
                thread?.status === 'idle' ? null : (thread?.status ?? null);

              return (
                <ItemRow
                  key={b.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(b)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') onOpen(b);
                  }}
                  className="cursor-pointer"
                >
                  <ItemMain>
                    <ItemIcon>
                      <ProjectGlyph icon={icon} size={16} />
                    </ItemIcon>
                    <ItemText className="gap-1">
                      <ItemName>{b.name}</ItemName>
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        {b.job && (
                          <span className="max-w-[360px] truncate type-caption text-muted-ink">
                            {b.job.split('\n')[0]}
                          </span>
                        )}
                        {on.length > 0 && (
                          <Meta icon={<ClockIcon size={12} />}>
                            {on.length === 1
                              ? describeSchedule(on[0]!.schedule)
                              : `${on.length} routines`}
                          </Meta>
                        )}
                        <ServerStack names={b.mcpServers} />
                      </span>
                    </ItemText>
                    <span className="flex shrink-0 flex-col items-end gap-1 text-right">
                      {state && (
                        <span className="flex items-center gap-1.5 type-caption text-body-strong">
                          <StatusDot
                            tone={state === 'waiting' ? 'warn' : 'idle'}
                            pulse={state === 'running'}
                          />
                          {state === 'waiting' ? 'Needs you' : 'Working'}
                        </span>
                      )}
                      {next !== null && (
                        <ItemDetail>Next: {upcoming(next)}</ItemDetail>
                      )}
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={e => {
                        e.stopPropagation();
                        onEdit(b.id);
                      }}
                    >
                      Settings
                    </Button>
                  </ItemMain>
                </ItemRow>
              );
            })}
            {bots.length === 0 && (
              <EmptyState
                title={view ? 'No bots yet' : 'Loading…'}
                detail="Describe a job above and Loop sets one up, or make one yourself with New."
              />
            )}
          </SettingsCard>
        </SettingsGroup>
      </PageBody>
    </Page>
  );
}
