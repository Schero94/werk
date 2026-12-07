import {BotIcon} from 'lucide-react';
import {type ReactElement, useContext} from 'react';

import {Markdown} from '@/components/markdown';
import {host} from '@/lib/host';

import {BotPeersContext} from './bot-peers-context';

/**
 * A message a bot sent into a regular thread (e.g. a task brief or follow-up from a listening bot).
 * Rendered as a distinct, clean card with the bot's face/name header and full Markdown body so lists,
 * inline code, and bold headings read cleanly instead of raw unformatted markdown text.
 */
export function BotThreadMessage({
  fromId,
  fromName,
  text,
  itemId,
}: {
  fromId: string;
  fromName: string;
  text: string;
  itemId: string;
}): ReactElement {
  const peers = useContext(BotPeersContext);
  const peer =
    (fromId ? peers.find(p => p.id === fromId) : undefined) ??
    (!fromId
      ? peers.find(
          p => p.name.trim().toLowerCase() === fromName.trim().toLowerCase(),
        )
      : undefined);

  return (
    <div
      className="my-2 overflow-hidden rounded-[12px] border border-hairline bg-surface"
      data-quote="bot"
      data-quote-from={fromName}
      data-quote-item={itemId}
    >
      <div className="flex items-center gap-2 border-b border-hairline bg-floor/50 px-3.5 py-2">
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface text-muted-ink">
          {peer ? peer.face(16) : <BotIcon size={13} />}
        </span>
        {peer ? (
          <button
            type="button"
            onClick={() => void host.openThread(peer.threadId)}
            className="min-w-0 cursor-pointer truncate type-small font-medium text-ink underline-offset-2 hover:underline"
          >
            {peer.name}
          </button>
        ) : (
          <span className="min-w-0 truncate type-small font-medium text-ink">
            {fromName}
          </span>
        )}
        <span className="rounded-md border border-hairline bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted-soft">
          Bot
        </span>
      </div>
      <div className="px-4 py-3 type-small wrap-break-word text-ink">
        <Markdown text={text} />
      </div>
    </div>
  );
}
