import {MessageSquareIcon} from 'lucide-react';
import {type ReactElement, useContext} from 'react';

import {ThreadsContext} from '@/features/threads/threads-context';

import {BotAskCard} from './bot-ask-card';
import {answerIn, useOtherThread} from './other-thread';

/**
 * What the threads a bot started are stuck on, answerable at the foot of its chat, as the bots it asked are (see
 * AskedBotsWaiting): a started thread is often one the user never opens, so its approvals would otherwise go unseen.
 */
export function StartedThreadsWaiting({
  ids,
}: {
  ids: readonly string[];
}): ReactElement {
  return (
    <>
      {ids.map(id => (
        <ThreadWaiting key={id} id={id} />
      ))}
    </>
  );
}

function ThreadWaiting({id}: {id: string}): ReactElement | null {
  const threads = useContext(ThreadsContext);
  const thread = threads.find(t => t.id === id);
  const waiting = thread?.status === 'waiting';
  const other = useOtherThread(waiting ? thread : undefined);
  if (!thread || !waiting || !other?.pending.length) return null;

  const answer = answerIn(id);

  return (
    <>
      {other.pending.map(p => (
        <BotAskCard
          key={p.id}
          name={thread.title || 'A thread'}
          avatar={
            <span className="flex size-[22px] items-center justify-center rounded-full bg-surface-card text-muted-ink">
              <MessageSquareIcon size={12} />
            </span>
          }
          item={p}
          onAnswer={answer}
        />
      ))}
    </>
  );
}
