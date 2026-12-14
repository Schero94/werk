import type {
  Bot,
  BotFace as BotFaceId,
  BotInput,
  BotRoutine,
  BotShape,
} from '@n8n-loop/protocol/host-api/bots';
import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  BellIcon,
  BellOffIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  PlayIcon,
  Settings2Icon,
} from 'lucide-react';
import {type PointerEvent as ReactPointerEvent, useRef, useState} from 'react';

import {PlusIcon, TrashIcon} from '@/components/icons';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {menuItemDangerClass} from '@/components/ui/menu-styles';
import {BotFace, moodOf} from '@/features/bots';
import {
  routineBusyReason,
  routineLine,
  routineScheduleLabel,
} from '@/features/bots/run-routine';
import {cn} from '@/lib/utils';

import {
  SidebarAction,
  SidebarLabel,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from './sidebar-parts';
import {sideNeed} from './thread-needs';
import {ThreadStatusMark} from './thread-row';

const BOTS_OPEN_KEY = 'rokura.sidebar.botsOpen';
const BOTS_HEIGHT_KEY = 'rokura.sidebar.botsHeight';
const DEFAULT_HEIGHT = 218;
const MIN_HEIGHT = 96;
const MAX_HEIGHT = 440;

function clampHeight(px: number): number {
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(px)));
}

function loadBotsOpen(): boolean {
  try {
    return localStorage.getItem(BOTS_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function saveBotsOpen(open: boolean): void {
  try {
    localStorage.setItem(BOTS_OPEN_KEY, open ? '1' : '0');
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function loadBotsHeight(): number {
  try {
    const raw = localStorage.getItem(BOTS_HEIGHT_KEY);
    if (!raw) return DEFAULT_HEIGHT;
    const parsed = Number(raw);

    return Number.isFinite(parsed) ? clampHeight(parsed) : DEFAULT_HEIGHT;
  } catch {
    return DEFAULT_HEIGHT;
  }
}

function saveBotsHeight(px: number): void {
  try {
    localStorage.setItem(BOTS_HEIGHT_KEY, String(clampHeight(px)));
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

const HERO_FACES: readonly {
  id: string;
  face: BotFaceId;
  shape: BotShape;
}[] = [
  {id: 'starter-1', face: 'iris', shape: 'orb'},
  {id: 'starter-2', face: 'lagoon', shape: 'cushion'},
  {id: 'starter-3', face: 'citrus', shape: 'puff'},
  {id: 'starter-4', face: 'dusk', shape: 'kitty'},
];

const STARTERS: readonly {
  label: string;
  tag: string;
  draft: BotInput;
}[] = [
  {
    label: 'Commit Reviewer',
    tag: 'on commit',
    draft: {
      name: 'Commit Reviewer',
      job: 'You review new commits for bugs, edge cases, regressions, and missing tests. Summarize what matters first, keep feedback concise, and flag only real issues.',
      face: 'lagoon',
      shape: 'cushion',
      mcpServers: [],
      policy: 'ask',
      routines: [],
      triggers: [
        {
          when: {source: 'loop', event: 'git.committed'},
          prompt:
            'Review the commit diff for bugs, edge cases, or missing tests, and summarize anything that needs fixing in a few lines.',
          enabled: true,
        },
      ],
    },
  },
  {
    label: 'Orchestrator',
    tag: 'on demand',
    draft: {
      name: 'Orchestrator',
      job: 'You coordinate work across my workspaces and bots. Break larger requests into focused coding threads, hand specialized tasks to the right bot, track progress, and report back concise outcomes with links.',
      face: 'citrus',
      shape: 'puff',
      mcpServers: [],
      policy: 'ask',
      routines: [],
      triggers: [],
      canCreateBots: true,
    },
  },
  {
    label: 'Standup Digest',
    tag: '9:00 AM',
    draft: {
      name: 'Standup Digest',
      job: "You put together a brief weekday morning update from recent threads and connected apps covering yesterday's progress, today's priorities, and anything blocked.",
      face: 'iris',
      shape: 'orb',
      mcpServers: [],
      policy: 'ask',
      routines: [
        {
          prompt:
            'Check my recent threads and connected apps, then summarize what moved forward since yesterday, what needs attention today, and anything blocked.',
          schedule: {kind: 'weekdays', time: '09:00'},
          enabled: true,
        },
      ],
    },
  },
];

/**
 * The collapsible, resizable Bots section pinned to the bottom of the unified sidebar.
 * Remembers its collapsed state and resized height across launches.
 */
export function BotsSection({
  bots,
  threads,
  activeBotId,
  onSelectBot,
  onNewBot,
  onBotSettings,
  onToggleBotMute,
  onDeleteBot,
  onRunBotRoutine,
}: {
  bots: readonly Bot[];
  threads: readonly ThreadSummary[];
  activeBotId: string | null;
  onSelectBot: (bot: Bot) => void;
  onNewBot: (draft?: BotInput) => void;
  onBotSettings: (bot: Bot) => void;
  onToggleBotMute: (bot: Bot) => void;
  onDeleteBot: (bot: Bot) => void;
  onRunBotRoutine: (bot: Bot, routine: BotRoutine) => void;
}) {
  const [open, setOpen] = useState(loadBotsOpen);
  const [height, setHeight] = useState(loadBotsHeight);
  const [resizing, setResizing] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startY: number;
    startH: number;
    lastH: number;
  } | null>(null);

  const toggleOpen = () => {
    setOpen(prev => {
      const next = !prev;
      saveBotsOpen(next);

      return next;
    });
  };

  const onResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const measured = listRef.current?.getBoundingClientRect().height ?? height;
    const startH = clampHeight(measured);
    dragRef.current = {startY: e.clientY, startH, lastH: startH};
    setResizing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = clampHeight(drag.startH + (drag.startY - e.clientY));
    drag.lastH = next;
    setHeight(next);
  };

  const onResizeEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setResizing(false);
    saveBotsHeight(drag.lastH);

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const collapsedNeed =
    !open && bots.length > 0 ? sideNeed([...threads]) : null;

  const threadById = new Map(threads.map(t => [t.id, t]));

  return (
    <div className="relative shrink-0 border-t border-hairline-soft">
      {open && bots.length > 0 && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize Bots section"
          onPointerDown={onResizeStart}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeEnd}
          onPointerCancel={onResizeEnd}
          className={cn(
            'group absolute inset-x-0 -top-1 z-10 flex h-2 cursor-row-resize items-center justify-center',
            resizing && 'select-none',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'h-px w-full transition-colors',
              resizing ? 'bg-ink/35' : 'bg-transparent group-hover:bg-ink/25',
            )}
          />
        </div>
      )}

      <div className="flex h-7 items-center justify-between px-2.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggleOpen}
          className="flex cursor-pointer items-center gap-1 type-caption font-medium tracking-wide text-muted-soft uppercase hover:text-ink"
        >
          {open ? (
            <ChevronDownIcon size={12} />
          ) : (
            <ChevronRightIcon size={12} />
          )}
          <span>Bots</span>
          {bots.length > 0 && (
            <span className="ml-0.5 text-[10px] opacity-60">{bots.length}</span>
          )}
          {collapsedNeed && (
            <span
              aria-label={collapsedNeed.text}
              title={collapsedNeed.text}
              className={cn('ml-1', collapsedNeed.dot)}
            />
          )}
        </button>
        <SidebarAction
          title="New bot"
          aria-label="New bot"
          onClick={() => onNewBot()}
        >
          <PlusIcon size={12} />
        </SidebarAction>
      </div>

      {open && bots.length > 0 && (
        <div
          ref={listRef}
          style={{maxHeight: height}}
          className="space-y-0.5 overflow-y-auto px-1.5 pb-1.5 [scrollbar-width:thin]"
        >
          {bots.map(bot => {
            const thread = threadById.get(bot.threadId);
            const active = activeBotId === bot.id;
            const routines = bot.routines.filter(r => r.prompt.trim());
            const busyReason = routineBusyReason(bot, thread);

            return (
              <ContextMenu key={bot.id}>
                <ContextMenuTrigger
                  render={
                    <SidebarRow active={active}>
                      <SidebarRowMain onClick={() => onSelectBot(bot)}>
                        <BotFace
                          face={bot.face}
                          shape={bot.shape}
                          size={16}
                          mood={moodOf(thread)}
                          seed={bot.id}
                        />
                        <SidebarLabel>{bot.name}</SidebarLabel>
                        {bot.muted && (
                          <BellOffIcon
                            size={11}
                            aria-label="Notifications muted"
                            className="shrink-0 text-muted-soft"
                          />
                        )}
                        {thread && <ThreadStatusMark thread={thread} />}
                      </SidebarRowMain>
                      <SidebarRowActions>
                        <SidebarAction
                          title="Bot settings"
                          aria-label={`Settings for ${bot.name}`}
                          onClick={() => onBotSettings(bot)}
                        >
                          <Settings2Icon size={12} />
                        </SidebarAction>
                      </SidebarRowActions>
                    </SidebarRow>
                  }
                />
                <ContextMenuContent className="min-w-48">
                  <ContextMenuGroup>
                    <ContextMenuLabel>{bot.name}</ContextMenuLabel>
                    {routines.length > 0 && (
                      <ContextMenuSub>
                        <ContextMenuSubTrigger>
                          <PlayIcon size={13} />
                          Run routine
                        </ContextMenuSubTrigger>
                        <ContextMenuSubContent className="min-w-52">
                          {routines.map(r => (
                            <ContextMenuItem
                              key={r.id}
                              disabled={Boolean(busyReason)}
                              title={busyReason}
                              onClick={() => {
                                if (!busyReason) onRunBotRoutine(bot, r);
                              }}
                            >
                              <ClockIcon size={13} />
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate">
                                  {routineLine(r)}
                                </span>
                                <span className="truncate text-[10.5px] text-muted-soft">
                                  {routineScheduleLabel(r)}
                                </span>
                              </span>
                            </ContextMenuItem>
                          ))}
                        </ContextMenuSubContent>
                      </ContextMenuSub>
                    )}
                    <ContextMenuItem onClick={() => onToggleBotMute(bot)}>
                      {bot.muted ? (
                        <BellIcon size={13} />
                      ) : (
                        <BellOffIcon size={13} />
                      )}
                      {bot.muted
                        ? 'Unmute notifications'
                        : 'Mute notifications'}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => onBotSettings(bot)}>
                      <Settings2Icon size={13} />
                      Bot settings
                    </ContextMenuItem>
                  </ContextMenuGroup>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    className={menuItemDangerClass}
                    onClick={() => onDeleteBot(bot)}
                  >
                    <TrashIcon size={13} />
                    Delete bot
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </div>
      )}

      {open && bots.length === 0 && (
        <div className="px-2.5 pt-1 pb-2.5">
          <div className="rounded-[10px] border border-hairline-soft bg-gradient-to-b from-floor-hover/60 to-floor-hover/20 p-3">
            <div className="flex items-center gap-1.5">
              {HERO_FACES.map(b => (
                <BotFace
                  key={b.id}
                  face={b.face}
                  shape={b.shape}
                  size={20}
                  mood="idle"
                  seed={b.id}
                />
              ))}
            </div>
            <div className="mt-2.5 text-[13px] font-medium text-ink">
              Automate recurring work
            </div>
            <p className="mt-1 type-caption leading-relaxed text-muted-soft">
              Set a schedule or trigger and let a bot handle reviews, triage,
              and digests in the background.
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1">
              {STARTERS.map(s => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => onNewBot(s.draft)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-hairline-soft bg-bg-main/45 px-2 py-0.5 text-[11px] text-muted-soft transition-colors hover:border-hairline hover:bg-selected hover:text-ink"
                >
                  <span>{s.label}</span>
                  <span className="text-[10px] opacity-60">{s.tag}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNewBot()}
              className="mt-3 flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-hairline bg-selected/85 text-[12px] font-medium text-ink transition-colors hover:bg-selected"
            >
              <PlusIcon size={12} />
              <span>New bot</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
