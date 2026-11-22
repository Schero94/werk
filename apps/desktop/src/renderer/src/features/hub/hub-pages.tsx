import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';

import {BotPages} from '@/features/bots/bot-pages';

import type {HubView} from './hub-view';

/** The Bots pages, whichever `hub` says; they talk to the host themselves. */
export function HubPages({
  hub,
  onLeave,
  workspace,
  bots,
  onOpenBot,
  onOpenThread,
}: {
  hub: HubView;
  /** Leaves Bots' page for a bot's conversation, never the one `gone` names (just deleted). */
  onLeave: (gone?: string) => void;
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
      onLeave={onLeave}
      onOpenBot={onOpenBot}
      onOpenThread={onOpenThread}
    />
  );
}
