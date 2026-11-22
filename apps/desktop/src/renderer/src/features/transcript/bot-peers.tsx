import {type ReactElement, useContext} from 'react';

import {ChevronRightIcon} from '@/components/icons';
import {ThreadsContext} from '@/features/threads/threads-context';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {BotAskCard} from './bot-ask-card';
import {type BotPeer, BotPeersContext} from './bot-peers-context';
import type {ToolItem} from './group-items';
import {answerIn, useOtherThread} from './other-thread';

function usePeer(by: {id?: string; name?: string}): BotPeer | undefined {
  const peers = useContext(BotPeersContext);
  const name = by.name?.trim().toLowerCase();

  return peers.find(p =>
    by.id ? p.id === by.id : p.name.trim().toLowerCase() === name,
  );
}

/** Another bot's name in a line about it ("From …", "Answer from …"): a click opens its conversation. */
export function BotName({id, name}: {id: string; name: string}): ReactElement {
  const peer = usePeer({id});
  if (!peer) return <>{name}</>;

  return (
    <button
      type="button"
      onClick={() => void host.openThread(peer.threadId)}
      className="cursor-pointer text-muted-ink underline-offset-2 hover:text-ink hover:underline"
    >
      {peer.name}
    </button>
  );
}

/**
 * A bot this one handed work to, among its bubbles: who it asked and how that's going, from the other bot's own
 * conversation, so a request stuck on the user's go-ahead there is plain here. A click opens that conversation.
 */
export function AskedBotRow({
  call,
  answered,
}: {
  call: ToolItem;
  /** Its answer already came back, so how the other bot is getting on now is about something else. */
  answered?: boolean;
}): ReactElement {
  const asked = (call.input ?? {}) as {bot?: string};
  const peer = usePeer({name: asked.bot});
  const threads = useContext(ThreadsContext);
  const thread =
    peer && !answered ? threads.find(t => t.id === peer.threadId) : undefined;

  const status = thread?.status;

  const how =
    status === 'waiting'
      ? 'Waiting for you'
      : status === 'running'
        ? (peer?.status ?? 'Working on it')
        : undefined;

  return (
    <button
      type="button"
      data-asked-bot
      disabled={!peer}
      onClick={() => peer && void host.openThread(peer.threadId)}
      className="group flex max-w-[80%] min-w-0 cursor-pointer items-center gap-2.5 self-start rounded-[20px] rounded-bl-[6px] border border-hairline px-3.5 py-2 text-left transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover disabled:cursor-default disabled:hover:bg-transparent"
    >
      {peer?.avatar}
      <span className="flex min-w-0 flex-col">
        <span className="truncate type-small text-ink">
          <span className="text-muted-ink">Asked </span>
          {peer?.name ?? asked.bot}
        </span>
        {how && (
          <span
            className={cn(
              'truncate type-caption',
              status === 'waiting'
                ? 'text-ink'
                : 'animate-thinking text-muted-soft',
            )}
          >
            {how}
          </span>
        )}
      </span>
      {peer && (
        <ChevronRightIcon
          size={14}
          className="shrink-0 text-muted-ink transition-colors duration-(--duration-fast) group-hover:text-ink"
        />
      )}
    </button>
  );
}

/**
 * What the bots this one asked are stuck on, answerable at the foot of its chat, after its latest words, rather than
 * only in their own chats: `names` are the bots with a request still open.
 */
export function AskedBotsWaiting({
  names,
}: {
  names: readonly string[];
}): ReactElement {
  return (
    <>
      {names.map(name => (
        <PeerWaiting key={name} name={name} />
      ))}
    </>
  );
}

function PeerWaiting({name}: {name: string}): ReactElement | null {
  const peer = usePeer({name});
  const threads = useContext(ThreadsContext);
  const thread = peer ? threads.find(t => t.id === peer.threadId) : undefined;
  const waiting = thread?.status === 'waiting';
  const other = useOtherThread(waiting ? thread : undefined);
  if (!peer || !waiting || !other?.pending.length) return null;

  const answer = answerIn(peer.threadId);

  return (
    <>
      {other.pending.map(p => (
        <BotAskCard
          key={p.id}
          name={peer.name}
          avatar={peer.avatar}
          item={p}
          onAnswer={answer}
        />
      ))}
    </>
  );
}
