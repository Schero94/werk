import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';

import {BotPages} from '@/features/bots/bot-pages';

import type {HubView} from './hub-view';

/** The Bots pages, whichever `hub` says; they talk to the host themselves. */
export function HubPages({
  hub,
  onHub,
  workspace,
  bots,
  onOpenBot,
  onOpenThread,
}: {
  hub: HubView;
  onHub: (next: HubView) => void;
  workspace: Workspace;
  bots: BotsView | null;
  onOpenBot: (bot: Bot) => void;
  onOpenThread: (threadId: string) => void;
}) {
  return (
    <BotPages
      page={hub}
      view={bots}
      workspace={workspace}
      onBots={() => onHub({page: 'bots'})}
      onEdit={(id, draft) => onHub({page: 'bot', id, ...(draft && {draft})})}
      onOpenBot={onOpenBot}
      onOpenThread={onOpenThread}
    />
  );
}
