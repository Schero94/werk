import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';

import {BotPages} from '@/features/bots/bot-pages';

import type {HubView} from './hub-view';

/** The Bots pages, whichever `hub` says; they talk to the host themselves. */
export function HubPages({
  hub,
  onLeave,
  bots,
  onOpenBot,
}: {
  hub: HubView;
  /** Leaves Bots' page for a bot's conversation, never the one `gone` names (just deleted). */
  onLeave: (gone?: string) => void;
  bots: BotsView | null;
  onOpenBot: (bot: Bot) => void;
}) {
  return (
    <BotPages page={hub} view={bots} onLeave={onLeave} onOpenBot={onOpenBot} />
  );
}
