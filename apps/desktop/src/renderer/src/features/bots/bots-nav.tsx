import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {BellIcon, BellOffIcon, Settings2Icon} from 'lucide-react';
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
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
  SidebarScroll,
  SidebarTop,
} from '@/features/sidebar';
import {cn} from '@/lib/utils';

import {BotFace} from './bot-face';
import {moodOf} from './bot-palette';

/**
 * The Bots column: New bot, then every bot as its face, its name and the latest line of its conversation (what it's
 * doing while it works). A row opens the bot's conversation; its menu has its settings.
 */
export function BotsNav({
  view,
  threads,
  botId,
  creating,
  onOpenBot,
  onNewBot,
  onSettings,
  onToggleMute,
  onDelete,
}: {
  view: BotsView | null;
  /** The bots' conversations, for each face's mood and whether its last answer is read. */
  threads: readonly ThreadSummary[];
  /** The bot whose conversation or settings are open, if one is. */
  botId: string | null;
  creating: boolean;
  onOpenBot: (bot: Bot) => void;
  onNewBot: () => void;
  onSettings: (bot: Bot) => void;
  onToggleMute: (bot: Bot) => void;
  onDelete: (bot: Bot) => void;
}): ReactNode {
  const bots = view?.bots ?? [];

  return (
    <>
      <SidebarTop title="Bots" />
      <div className="shrink-0 px-2 pt-0.5 pb-2">
        <SidebarNav active={creating} onClick={onNewBot}>
          <PlusIcon size={14} />
          New bot
        </SidebarNav>
      </div>
      <SidebarScroll>
        {bots.length === 0 ? (
          <p className="px-2 py-1 type-small text-muted-ink">
            Your bots will show up here.
          </p>
        ) : (
          <ul className="flex flex-col gap-px">
            {bots.map(bot => (
              <BotRow
                key={bot.id}
                bot={bot}
                thread={threads.find(t => t.id === bot.threadId)}
                line={view?.status?.[bot.id] ?? view?.last?.[bot.id]}
                active={bot.id === botId}
                onOpen={() => onOpenBot(bot)}
                onSettings={() => onSettings(bot)}
                onToggleMute={() => onToggleMute(bot)}
                onDelete={() => onDelete(bot)}
              />
            ))}
          </ul>
        )}
      </SidebarScroll>
    </>
  );
}

function BotRow({
  bot,
  thread,
  line,
  active,
  onOpen,
  onSettings,
  onToggleMute,
  onDelete,
}: {
  bot: Bot;
  thread: ThreadSummary | undefined;
  /** What it's doing, else the latest line of its conversation. */
  line: string | undefined;
  active: boolean;
  onOpen: () => void;
  onSettings: () => void;
  onToggleMute: () => void;
  onDelete: () => void;
}) {
  const unread = Boolean(thread?.unread) && !active;

  return (
    <li>
      <SidebarRow active={active} className="h-12">
        <SidebarRowMain
          className="gap-2.5"
          onClick={onOpen}
          aria-current={active ? 'page' : undefined}
          title={line ? `${bot.name}\n${line}` : bot.name}
        >
          <BotFace
            face={bot.face}
            shape={bot.shape}
            size={30}
            mood={moodOf(thread)}
            seed={bot.id}
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex items-center gap-1.5">
              <span className="truncate font-medium text-ink">{bot.name}</span>
              {bot.muted && (
                <BellOffIcon
                  size={12}
                  aria-label="Notifications muted"
                  className="shrink-0 text-muted-soft"
                />
              )}
            </span>
            <span
              className={cn(
                'truncate type-caption text-muted-ink',
                unread && 'text-body-strong',
              )}
            >
              {line ?? 'Say hi to get started'}
            </span>
          </span>
        </SidebarRowMain>
        <SidebarRowActions>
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
              <DropdownMenuItem onClick={onToggleMute}>
                {bot.muted ? <BellIcon size={13} /> : <BellOffIcon size={13} />}
                {bot.muted ? 'Unmute notifications' : 'Mute notifications'}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onSettings}>
                <Settings2Icon size={13} />
                Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <TrashIcon size={13} />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarRowActions>
      </SidebarRow>
    </li>
  );
}
