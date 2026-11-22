import type {Bot, BotInput, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

import {BotEditPage} from './bot-edit-page';
import {BotsPage} from './bots-page';

/** The Bots overview, or one bot's settings (a new bot when the id is null). */
export function BotPages({
  page,
  view,
  workspace,
  onBots,
  onEdit,
  onOpenBot,
  onOpenThread,
}: {
  page: {page: 'bots'} | {page: 'bot'; id: string | null; draft?: BotInput};
  view: BotsView | null;
  workspace: Workspace;
  onBots: () => void;
  /** Opens a bot's settings, or a new bot's (null), filled in from a draft when there is one. */
  onEdit: (id: string | null, draft?: BotInput) => void;
  onOpenBot: (bot: Bot) => void;
  onOpenThread: (id: string) => void;
}) {
  if (page.page === 'bots')
    return (
      <BotsPage
        view={view}
        workspace={workspace}
        onOpen={onOpenBot}
        onEdit={onEdit}
        onNew={() => onEdit(null)}
        onDrafted={draft => onEdit(null, draft)}
      />
    );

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
      onCancel={onBots}
      onSave={async input => {
        try {
          const saved = await host.saveBot(page.id, input);
          // A new bot opens its conversation, ready to say hi to; a changed one goes back to the list.
          if (existing) onBots();
          else onOpenBot(saved);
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
          .then(onBots)
          .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'));
      }}
    />
  );
}
