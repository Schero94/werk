import {type ReactElement, type ReactNode, useState} from 'react';

import {CodePre} from '@/components/code-block';
import {ChevronRightIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';

import type {PendingItem} from './other-thread';
import {PendingCard} from './pending-card';
import type {Answer} from './transcript-reducer';

/**
 * Another bot's request for the user's go-ahead, at the foot of the chat that asked it: who needs it and what for, in
 * a line, with the request itself a click away. Questions and proposals need the user's input, so keep their card.
 */
export function BotAskCard({
  name,
  avatar,
  item,
  onAnswer,
}: {
  name: string;
  avatar?: ReactNode;
  item: PendingItem;
  onAnswer: Answer;
}): ReactElement {
  // Gone as soon as it's answered, rather than once the other bot's conversation is read again.
  const [answered, setAnswered] = useState(false);
  const plain = askedFor(item);
  if (!plain) return <PendingCard item={item} onAnswer={onAnswer} />;
  if (answered) return <></>;

  const answer = (approved: boolean) => {
    setAnswered(true);
    void onAnswer(item.id, approved);
  };

  return (
    <div
      data-bot-ask
      className="flex w-fit max-w-[80%] min-w-[260px] flex-col gap-2.5 self-start rounded-[20px] rounded-bl-[6px] border border-hairline px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-2 type-caption text-muted-ink">
        {avatar}
        <span className="truncate">
          <span className="text-ink">{name}</span> needs your OK
        </span>
      </div>
      <div className="type-body text-pretty text-ink">{plain.title}</div>
      {plain.detail && (
        <details className="group -mt-1 type-caption text-muted-ink">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 select-none hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              size={12}
              className="transition-transform group-open:rotate-90"
            />
            Details
          </summary>
          <CodePre className="mt-1.5 max-h-48 overflow-auto px-2.5 py-2">
            {plain.detail}
          </CodePre>
        </details>
      )}
      <div className="flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={() => answer(false)}>
          Don't allow
        </Button>
        <Button size="sm" onClick={() => answer(true)}>
          Allow
        </Button>
      </div>
    </div>
  );
}

/** What the request is for in a few plain words, and what exactly it would do; none for questions and proposals. */
function askedFor(
  item: PendingItem,
): {title: string; detail?: string} | undefined {
  const a = item.action;

  switch (a.kind) {
    case 'exec':
      return {
        title: item.purpose ?? 'Run a command',
        detail: a.command,
      };
    case 'mcp':
      return {
        title: a.summary ?? item.purpose ?? `Use ${a.tool} in ${a.server}`,
        detail: JSON.stringify(a.input, null, 2),
      };
    case 'write':
      return {
        title: item.purpose ?? `Change ${a.path.split('/').at(-1)}`,
        detail: a.preview,
      };
    case 'external':
      return {
        title: `Open a folder outside its workspace`,
        detail: a.directory,
      };
    default:
      return undefined;
  }
}
