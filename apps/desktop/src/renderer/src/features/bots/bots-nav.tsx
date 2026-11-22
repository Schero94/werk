import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {LayoutListIcon, Settings2Icon} from 'lucide-react';
import type {ReactNode} from 'react';

import {PlusIcon} from '@/components/icons';
import type {HubView} from '@/features/automations/hub-view';
import {ProjectGlyph} from '@/features/projects';
import {
  SidebarAction,
  SidebarLabel,
  SidebarMeta,
  SidebarNav,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
  ThreadStatusMark,
} from '@/features/sidebar';

/**
 * The Bots column: New bot, the overview, then every bot. A bot's row opens its conversation, with a mark for what it's
 * doing or waiting on; its settings are a hover action away.
 */
export function BotsNav({
  view,
  projects,
  threads,
  hub,
  threadId,
  onHub,
  onOpenBot,
}: {
  view: BotsView | null;
  /** For each bot's icon, which lives on its place. */
  projects: readonly Project[];
  threads: readonly ThreadSummary[];
  /** The Bots page in front, if one is. */
  hub: HubView | null;
  /** The conversation open in place of a page, if one is. */
  threadId: string | null;
  onHub: (next: HubView) => void;
  onOpenBot: (bot: Bot) => void;
}): ReactNode {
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

        {bots.length > 0 && (
          <>
            <SidebarSection className="mt-5">Your bots</SidebarSection>
            <ul className="flex flex-col gap-px">
              {bots.map(b => {
                const thread = threads.find(t => t.id === b.threadId);
                const icon =
                  b.icon ?? projects.find(p => p.id === b.projectId)?.icon;

                const chatting = !hub && b.threadId === threadId;
                const editing = hub?.page === 'bot' && hub.id === b.id;

                return (
                  <li key={b.id}>
                    <SidebarRow active={chatting || editing}>
                      <SidebarRowMain
                        onClick={() => onOpenBot(b)}
                        aria-current={chatting ? 'page' : undefined}
                        title={b.name}
                      >
                        <ProjectGlyph icon={icon} size={14} />
                        <SidebarLabel>{b.name}</SidebarLabel>
                        {thread && (
                          <span className="flex w-4 shrink-0 justify-center">
                            <ThreadStatusMark thread={thread} />
                          </span>
                        )}
                      </SidebarRowMain>
                      <SidebarRowActions>
                        <SidebarAction
                          onClick={() => onHub({page: 'bot', id: b.id})}
                          title="Settings"
                          aria-label={`${b.name}'s settings`}
                        >
                          <Settings2Icon size={12} />
                        </SidebarAction>
                      </SidebarRowActions>
                    </SidebarRow>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {view && bots.length === 0 && (
          <p className="mt-3 px-2 py-1 type-small text-muted-ink">
            Your bots will show up here.
          </p>
        )}
      </SidebarScroll>
    </>
  );
}
