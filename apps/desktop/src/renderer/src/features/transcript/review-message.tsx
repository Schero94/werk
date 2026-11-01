import {MessageSquareIcon} from 'lucide-react';

import {CodeBlock, languageFor} from '@/components/code-block';
import type {ReviewMessage} from '@/lib/review-message';

export function ReviewMessageCard({review}: {review: ReviewMessage}) {
  const n = review.comments.length;
  return (
    <div className="w-full overflow-hidden rounded-[16px] rounded-br-[6px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-3 pb-2 type-small font-medium text-ink">
        <MessageSquareIcon size={14} className="text-muted-ink" />
        Code review
        {n > 0 && (
          <span className="type-caption font-normal text-muted-ink">
            · {n} {n === 1 ? 'comment' : 'comments'}
          </span>
        )}
      </div>
      {review.summary && (
        <p className="px-4 pb-3 type-body whitespace-pre-wrap wrap-break-word text-ink">
          {review.summary}
        </p>
      )}
      {n > 0 && (
        <ul className="flex flex-col gap-2 px-2 pb-2">
          {review.comments.map((c, i) => {
            const slash = c.path.lastIndexOf('/');
            return (
              <li
                // oxlint-disable-next-line react/no-array-index-key -- a sent review never changes
                key={i}
                className="overflow-hidden rounded-[12px] border border-hairline-soft bg-surface"
              >
                <div className="flex min-w-0 items-baseline gap-2 px-3 pt-2.5 pb-2">
                  <span
                    className="min-w-0 truncate font-mono text-[12px]"
                    title={c.path}
                  >
                    <span className="text-muted-ink">
                      {c.path.slice(0, slash + 1)}
                    </span>
                    <span className="font-semibold text-ink">
                      {c.path.slice(slash + 1)}
                    </span>
                  </span>
                  <span className="ml-auto shrink-0 type-caption text-muted-soft">
                    {c.lines}
                  </span>
                </div>
                <CodeBlock
                  code={c.code}
                  language={languageFor(c.path)}
                  startingLineNumber={c.startLine}
                  wrap
                  className="mx-3 max-h-[160px] py-2 text-[12px]"
                />
                <p className="px-3 pt-2 pb-3 type-small whitespace-pre-wrap wrap-break-word text-ink">
                  {c.text}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
