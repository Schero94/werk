import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';

import {BotPages} from '@/features/bots/bot-pages';
import type {MemoryData} from '@/features/memory';

import type {HubView} from './hub-view';
import {InboxPage} from './inbox-page';
import type {Inbox} from './use-inbox';

/** The Inbox and Bots pages, whichever `hub` says; they talk to the host themselves. */
export function HubPages({
  hub,
  onHub,
  workspace,
  memory,
  inbox,
  bots,
  onOpenBot,
  onOpenThread,
  onOpenMemory,
}: {
  hub: HubView;
  onHub: (next: HubView) => void;
  workspace: Workspace;
  /** Long-term memory, for the suggestions waiting on the user. */
  memory: MemoryData;
  /** The Inbox's entries and the one picked in its sidebar. */
  inbox: Inbox;
  bots: BotsView | null;
  onOpenBot: (bot: Bot) => void;
  onOpenThread: (threadId: string) => void;
  onOpenMemory: () => void;
}) {
  switch (hub.page) {
    case 'bots':
    case 'bot':
      return (
        <BotPages
          page={hub}
          view={bots}
          workspace={workspace}
          onBots={() => onHub({page: 'bots'})}
          onEdit={(id, draft) =>
            onHub({page: 'bot', id, ...(draft && {draft})})
          }
          onOpenBot={onOpenBot}
          onOpenThread={onOpenThread}
        />
      );
    case 'inbox':
      return (
        <InboxPage
          inbox={inbox}
          projects={workspace.projects}
          memory={memory}
          threads={workspace.threads}
          onOpenMemory={onOpenMemory}
          onOpenThread={onOpenThread}
        />
      );
  }
}
