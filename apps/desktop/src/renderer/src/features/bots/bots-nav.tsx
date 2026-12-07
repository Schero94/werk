import type {Bot, BotRoutine, BotsView} from '@n8n-loop/protocol/host-api/bots';
import {describeSchedule} from '@n8n-loop/protocol/host-api/schedule';
import {describeTrigger} from '@n8n-loop/protocol/host-api/triggers';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  BellIcon,
  BellOffIcon,
  ClockIcon,
  FolderIcon,
  Settings2Icon,
  ZapIcon,
} from 'lucide-react';
import type {ReactNode} from 'react';

import {MoreIcon, PlusIcon, TrashIcon} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  SidebarAction,
  SidebarNav,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
} from '@/features/sidebar';
import {cn} from '@/lib/utils';

import {BotFace} from './bot-face';
import {moodOf} from './bot-palette';
import {routineBusyReason, routineLine} from './run-routine';

function folderName(path: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/);

  return parts[parts.length - 1] || path;
}

/**
 * The Bots column: shows the active bot's profile (identity, job, routines, triggers, connected apps and folders),
 * since switching between bots lives on the app rail. On "New bot" or with no bots yet, shows a brief prompt instead.
 */
export function BotsNav({
  view,
  threads,
  projects = [],
  botId,
  creating,
  onNewBot,
  onSettings,
  onToggleMute,
  onDelete,
  onRunRoutine,
}: {
  view: BotsView | null;
  /** The bots' conversations, for the active bot's mood. */
  threads: readonly ThreadSummary[];
  /** User's projects, so trigger filters can display workspace names. */
  projects?: readonly Project[];
  /** The bot whose conversation or settings are open, if one is. */
  botId: string | null;
  creating: boolean;
  onNewBot: () => void;
  onSettings: (bot: Bot) => void;
  onToggleMute: (bot: Bot) => void;
  onDelete: (bot: Bot) => void;
  /** Runs one of the bot's routines immediately, when available. */
  onRunRoutine?: (bot: Bot, routine: BotRoutine) => void;
}): ReactNode {
  const bots = view?.bots ?? [];
  const bot = botId ? bots.find(b => b.id === botId) : undefined;

  if (creating || !bot) {
    let message =
      'Pick a bot from the rail to see its job, routines, and access.';

    if (creating) {
      message =
        'Give your bot a job, connect the apps it needs, and add routines or triggers.';
    } else if (bots.length === 0) {
      message =
        'Bots work on a schedule or react to events, each in its own conversation.';
    }

    return (
      <>
        <SidebarTop title={creating ? 'New bot' : 'Bots'} />
        <SidebarScroll>
          <div className="flex flex-col gap-3 px-2 py-1">
            <p className="type-small leading-relaxed text-muted-ink">
              {message}
            </p>
            {!creating && (
              <SidebarNav onClick={onNewBot}>
                <PlusIcon size={14} />
                New bot
              </SidebarNav>
            )}
          </div>
        </SidebarScroll>
      </>
    );
  }

  const thread = threads.find(t => t.id === bot.threadId);
  const busyReason = routineBusyReason(bot, thread);
  const projectName = (id: string) => projects.find(p => p.id === id)?.name;
  const routines = bot.routines.filter(r => r.prompt.trim());
  const triggers = bot.triggers ?? [];
  const apps = bot.mcpServers ?? [];
  const folders = bot.folders ?? [];
  const hasAccess = apps.length > 0 || folders.length > 0;

  return (
    <>
      <SidebarTop
        title={bot.name}
        actions={
          <>
            <SidebarAction
              title="Bot settings"
              aria-label={`Settings for ${bot.name}`}
              onClick={() => onSettings(bot)}
            >
              <Settings2Icon size={14} />
            </SidebarAction>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarAction
                    title="Bot actions"
                    aria-label={`Actions for ${bot.name}`}
                  />
                }
              >
                <MoreIcon size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                sideOffset={6}
                className="min-w-44"
              >
                <DropdownMenuItem onClick={() => onToggleMute(bot)}>
                  {bot.muted ? (
                    <BellIcon size={13} />
                  ) : (
                    <BellOffIcon size={13} />
                  )}
                  {bot.muted ? 'Unmute notifications' : 'Mute notifications'}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onSettings(bot)}>
                  <Settings2Icon size={13} />
                  Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => onDelete(bot)}
                >
                  <TrashIcon size={13} />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      <SidebarScroll>
        <div className="flex flex-col gap-3 px-2 pb-4">
          {/* Identity & job */}
          <div className="flex items-start gap-2.5 rounded-[10px] border border-hairline-soft bg-[color-mix(in_oklab,var(--color-floor),var(--color-ink)_2%)] p-2.5">
            <BotFace
              face={bot.face}
              shape={bot.shape}
              size={32}
              mood={moodOf(thread)}
              seed={bot.id}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[12.5px] font-medium text-ink">
                  {bot.name}
                </span>
                {bot.muted && (
                  <BellOffIcon
                    size={11}
                    aria-label="Notifications muted"
                    className="shrink-0 text-muted-soft"
                  />
                )}
              </div>
              {bot.job.trim() ? (
                <p className="mt-1 line-clamp-4 text-[11.5px] leading-snug text-muted-ink">
                  {bot.job.trim()}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => onSettings(bot)}
                  className="mt-1 cursor-pointer text-[11.5px] text-muted-soft hover:text-ink"
                >
                  Add a job in settings…
                </button>
              )}
            </div>
          </div>

          {/* Routines */}
          {routines.length > 0 && (
            <div className="flex flex-col gap-0.5">
              <SidebarSection className="mt-1 px-1.5">Routines</SidebarSection>
              {routines.map(r => {
                const label = routineLine(r);
                const when = r.enabled
                  ? describeSchedule(r.schedule)
                  : 'Paused';

                const disabled = Boolean(busyReason);

                const rowClass = cn(
                  'flex w-full items-start gap-2 rounded-[7px] px-1.5 py-1.5 text-left text-[12px] text-ink transition-colors',
                  (!r.enabled || disabled) && 'opacity-60',
                  onRunRoutine &&
                    (disabled
                      ? 'cursor-not-allowed'
                      : 'cursor-pointer hover:bg-floor-hover'),
                );

                const content = (
                  <>
                    <ClockIcon
                      size={13}
                      className="mt-0.5 shrink-0 text-muted-soft"
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate">{label}</span>
                      <span className="truncate text-[11px] text-muted-soft">
                        {when}
                      </span>
                    </span>
                  </>
                );

                return onRunRoutine ? (
                  <button
                    key={r.id}
                    type="button"
                    disabled={disabled}
                    title={
                      busyReason
                        ? `${label}\n${busyReason}`
                        : `${label}\n${when} · Click to run now`
                    }
                    onClick={() => {
                      if (!busyReason) onRunRoutine(bot, r);
                    }}
                    className={rowClass}
                  >
                    {content}
                  </button>
                ) : (
                  <div
                    key={r.id}
                    title={`${label}\n${when}`}
                    className={rowClass}
                  >
                    {content}
                  </div>
                );
              })}
            </div>
          )}

          {/* Triggers */}
          {triggers.length > 0 && (
            <div className="flex flex-col gap-0.5">
              <SidebarSection className="mt-1 px-1.5">Triggers</SidebarSection>
              {triggers.map(t => {
                const label = describeTrigger(t.when, projectName);

                return (
                  <div
                    key={t.id}
                    title={t.prompt ? `${label}\n${t.prompt}` : label}
                    className={cn(
                      'flex items-center gap-2 rounded-[7px] px-1.5 py-1.5 text-[12px] text-ink',
                      !t.enabled && 'opacity-60',
                    )}
                  >
                    <ZapIcon size={13} className="shrink-0 text-muted-soft" />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Connected apps & folders */}
          {hasAccess && (
            <div className="flex flex-col gap-1.5">
              <SidebarSection className="mt-1 px-1.5">Access</SidebarSection>
              <div className="flex flex-wrap gap-1 px-1.5">
                {apps.map(app => (
                  <span
                    key={app}
                    className="rounded-[6px] border border-hairline-soft px-2 py-0.5 text-[11px] text-muted-ink"
                  >
                    {app}
                  </span>
                ))}
                {folders.map(folder => (
                  <span
                    key={folder}
                    title={folder}
                    className="inline-flex items-center gap-1 rounded-[6px] border border-hairline-soft px-2 py-0.5 text-[11px] text-muted-ink"
                  >
                    <FolderIcon size={10} />
                    {folderName(folder)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </SidebarScroll>
    </>
  );
}
