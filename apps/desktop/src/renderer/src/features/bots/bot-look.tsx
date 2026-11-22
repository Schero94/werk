import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {QueuedMessage} from '@n8n-loop/protocol/host-api/types';

import {ProjectGlyph} from '@/features/projects/project-icon';
import type {BotLook} from '@/features/transcript';

/**
 * How the bot shows in its conversation while it works: its icon, what it's doing when that's known, the messages
 * sent to it that it hasn't put in the conversation yet, and the other bots it may talk to.
 */
export function botLook(
  bot: Bot,
  view: BotsView | null,
  queued: readonly QueuedMessage[] = [],
): BotLook {
  const status = view?.status?.[bot.id];
  const sent = queued
    .filter(m => m.steering)
    .map(m => ({
      id: m.id,
      text: m.text.trim() || m.attachments.map(a => a.name).join(', '),
    }));

  const peers = (view?.bots ?? [])
    .filter(b => b.id !== bot.id)
    .map(b => ({
      id: b.id,
      name: b.name,
      threadId: b.threadId,
      avatar: (
        <ProjectGlyph
          icon={b.icon && {...b.icon, background: true}}
          size={18}
        />
      ),
      ...(view?.status?.[b.id] && {status: view.status[b.id]}),
    }));

  return {
    name: bot.name,
    avatar: (
      <ProjectGlyph
        icon={bot.icon && {...bot.icon, background: true}}
        size={22}
      />
    ),
    ...(status && {status}),
    ...(sent.length > 0 && {sent}),
    ...(peers.length > 0 && {peers}),
  };
}
