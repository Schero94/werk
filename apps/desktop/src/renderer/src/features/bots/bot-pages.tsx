import type {Bot, BotInput, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

import {BotEditPage} from './bot-edit-page';

/** One bot's settings, or a new bot's when the id is null. */
export function BotPages({
  page,
  view,
  workspace,
  onLeave,
  onOpenBot,
  onOpenThread,
}: {
  page: {page: 'bot'; id: string | null; draft?: BotInput};
  view: BotsView | null;
  workspace: Workspace;
  /** Leaves the page for a bot's conversation, never the one `gone` names (just deleted). */
  onLeave: (gone?: string) => void;
  onOpenBot: (bot: Bot) => void;
  onOpenThread: (id: string) => void;
}) {
  const existing = page.id ? view?.bots.find(b => b.id === page.id) : undefined;

  if (page.id && !existing) return null;

  return (
    <BotEditPage
      // A new draft starts the form again.
      key={page.id ?? `new:${page.draft?.name ?? ''}`}
      existing={existing}
      start={page.draft}
      threads={workspace.threads}
      onOpenThread={onOpenThread}
      // A bot's settings go back to its conversation.
      onCancel={() => (existing ? onOpenBot(existing) : onLeave())}
      onSave={async input => {
        try {
          // Saved, the bot's conversation opens: a new one ready to say hi to, a changed one where it was.
          onOpenBot(await host.saveBot(page.id, input));
        } catch (err) {
          notify(ipcErrorMessage(err), 'error');
        }
      }}
      onDelete={bot => {
        if (
          !confirm(
            `Delete ${bot.name}? Its conversation and folder go with it.`,
          )
        )
          return;
        void host
          .deleteBot(bot.id)
          .then(() => onLeave(bot.id))
          .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'));
      }}
    />
  );
}
