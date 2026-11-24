import {ChevronRightIcon, MessageSquareQuoteIcon} from 'lucide-react';

import {CodeBlock, CodePre} from '@/components/code-block';
import {languageFor} from '@/components/code-languages';
import {Inline} from '@/features/changes/ask-card';
import {QuoteExcerpt} from '@/features/comments/quote-excerpt';
import {
  type CommentsMessage,
  type CommentsQuote,
  quoteLabel,
} from '@/lib/comments-message';

import {DiffCommentItem} from './review-message';

/**
 * A sent batch of the thread's comments, in the style of a sent code review: the note, then each quote or diff comment
 * as the tray showed it, with the text the agent got behind a toggle.
 */
export function CommentsMessageCard({
  message,
  text,
  replyLabel,
}: {
  message: CommentsMessage;
  /** The message as sent. */
  text: string;
  /** Whose replies "On your reply" quotes, e.g. a bot's name in its conversation. */
  replyLabel?: string;
}) {
  const n = message.items.length;

  return (
    <div className="w-full overflow-hidden rounded-[16px] rounded-br-[6px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-3 pb-2 type-small font-medium text-ink">
        <MessageSquareQuoteIcon size={14} className="text-muted-ink" />
        Comments
        <span className="type-caption font-normal text-muted-ink">· {n}</span>
      </div>
      {message.note && (
        <p className="px-4 pb-3 type-body whitespace-pre-wrap wrap-break-word text-ink">
          {message.note}
        </p>
      )}
      <ul className="flex flex-col gap-2 px-2 pb-2">
        {message.items.map((item, i) =>
          // A sent batch never changes
          item.kind === 'diff' ? (
            <DiffCommentItem key={i} comment={item} />
          ) : (
            <QuoteItem key={i} item={item} replyLabel={replyLabel} />
          ),
        )}
      </ul>
      <details className="group/sees px-4 pb-3">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 type-caption text-muted-soft transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon
            size={12}
            className="transition-[rotate] group-open/sees:rotate-90"
          />
          What the agent sees
        </summary>
        <CodePre className="mt-2 max-h-[280px] text-[12px]">{text}</CodePre>
      </details>
    </div>
  );
}

function QuoteItem({
  item,
  replyLabel,
}: {
  item: CommentsQuote;
  replyLabel?: string;
}) {
  const {label, path, startLine} = quoteLabel(item.heading, replyLabel);

  return (
    <li className="overflow-hidden rounded-[12px] border border-hairline-soft bg-surface">
      <div className="flex min-w-0 items-baseline gap-2 px-3 pt-2.5 pb-2">
        <span className="min-w-0 truncate type-caption text-muted-soft">
          <Inline text={label} />
        </span>
      </div>
      {item.code && path ? (
        <CodeBlock
          code={item.code.text}
          language={languageFor(item.code.lang ?? path)}
          startingLineNumber={startLine}
          wrap
          className="mx-3 max-h-[160px] py-2 text-[12px]"
        />
      ) : (
        <div className="px-3">
          <QuoteExcerpt quote={item.quote} code={item.code} clamp={false} />
        </div>
      )}
      {item.comment ? (
        <p className="px-3 pt-2 pb-3 type-small whitespace-pre-wrap wrap-break-word text-ink">
          {item.comment}
        </p>
      ) : (
        <div className="h-2.5" />
      )}
    </li>
  );
}
