import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {LayoutListIcon, MessageSquareIcon, Settings2Icon} from 'lucide-react';
import type {ReactNode} from 'react';

import {PlusIcon} from '@/components/icons';
import type {HubView} from '@/features/hub/hub-view';
import {
  SidebarMeta,
  SidebarNav,
  SidebarScroll,
  SidebarTop,
  ThreadStatusMark,
} from '@/features/sidebar';

/**
 * The Bots column. The bots themselves are on the rail; with one picked, the column holds its pages (its conversation,
 * with a mark for what it's doing or waiting on, and its settings). With none, New bot and the overview.
 */
export function BotsNav({
  view,
  bot,
  threads,
  hub,
  threadId,
  onHub,
  onOpenBot,
}: {
  view: BotsView | null;
  /** The bot picked on the rail, if one is. */
  bot: Bot | null;
  threads: readonly ThreadSummary[];
  /** The Bots page in front, if one is. */
  hub: HubView | null;
  /** The conversation open in place of a page, if one is. */
  threadId: string | null;
  onHub: (next: HubView) => void;
  onOpenBot: (bot: Bot) => void;
}): ReactNode {
  if (bot) {
    const thread = threads.find(t => t.id === bot.threadId);
    const chatting = !hub && bot.threadId === threadId;
    const editing = hub?.page === 'bot' && hub.id === bot.id;

    return (
      <>
        <SidebarTop title={bot.name} />
        <SidebarScroll>
          <div className="flex flex-col gap-0.5">
            <SidebarNav
              active={chatting}
              aria-current={chatting ? 'page' : undefined}
              onClick={() => onOpenBot(bot)}
            >
              <MessageSquareIcon size={14} />
              <span className="min-w-0 flex-1 truncate">Conversation</span>
              {thread && (
                <span className="flex w-4 shrink-0 justify-center">
                  <ThreadStatusMark thread={thread} />
                </span>
              )}
            </SidebarNav>
            <SidebarNav
              active={editing}
              aria-current={editing ? 'page' : undefined}
              onClick={() => onHub({page: 'bot', id: bot.id})}
            >
              <Settings2Icon size={14} />
              <span className="min-w-0 flex-1 truncate">Settings</span>
            </SidebarNav>
          </div>
        </SidebarScroll>
      </>
    );
  }

  const bots = view?.bots ?? [];

  return (
    <>
      <SidebarTop title="Bots" />
      <div className="shrink-0 px-2 pt-0.5 pb-2">
        <SidebarNav
          active={hub?.page === 'bot' && hub.id === null}
          onClick={() => onHub({page: 'bot', id: null})}
        >
          <PlusIcon size={14} />
          New bot
        </SidebarNav>
      </div>
      <SidebarScroll>
        <div className="flex flex-col gap-0.5">
          <SidebarNav
            active={hub?.page === 'bots'}
            aria-current={hub?.page === 'bots' ? 'page' : undefined}
            onClick={() => onHub({page: 'bots'})}
          >
            <LayoutListIcon size={14} />
            <span className="min-w-0 flex-1 truncate">All bots</span>
            {bots.length > 0 && <SidebarMeta>{bots.length}</SidebarMeta>}
          </SidebarNav>
        </div>
      </SidebarScroll>
    </>
  );
}
