import {ChevronDownIcon, LinkIcon} from 'lucide-react';
import {type ReactNode, useLayoutEffect, useRef, useState} from 'react';

import {cn} from '@/lib/utils';

/** Height a user message is cut to before it fades out behind "Show more" (about 10 lines). */
const COLLAPSED_PX = 240;

const URL_RE = /https?:\/\/[^\s<>"'`]+/g;

/** Splits text into plain runs and clickable links (opened in the system browser). */
function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;

  for (const match of text.matchAll(URL_RE)) {
    // Trailing punctuation usually ends the sentence, not the URL.
    const url = match[0].replace(/[.,;:!?)\]}]+$/, '');
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    out.push(
      <a
        key={start}
        href={url}
        target="_blank"
        rel="noreferrer"
        title={url}
        className="rounded-[4px] text-ink underline decoration-hairline decoration-1 underline-offset-[3px] transition-[color,text-decoration-color] duration-(--duration-fast) hover:text-primary hover:decoration-primary"
      >
        <LinkIcon
          size={12}
          className="mr-1 inline-block -translate-y-px align-middle opacity-60"
          aria-hidden
        />
        {url}
      </a>,
    );

    last = start + url.length;
  }

  if (last < text.length) out.push(text.slice(last));

  return out;
}

/** A sent user message's text bubble; long ones collapse behind a fade that is itself the "Show more" toggle. */
export function UserMessageText({text}: {text: string}) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure the full text height, so the bubble's width changes (window resize) re-decide it.
    const measure = () => setOverflows(el.scrollHeight > COLLAPSED_PX + 24);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);

    return () => observer.disconnect();
  }, []);

  const collapsed = overflows && !open;

  return (
    <div className="flex flex-col items-end">
      <div
        ref={ref}
        className={cn(
          'relative overflow-hidden rounded-[20px] rounded-br-[6px] bg-surface-card px-4 py-2.5 whitespace-pre-wrap wrap-break-word text-ink',
          overflows && 'pb-10',
        )}
        style={collapsed ? {maxHeight: COLLAPSED_PX} : undefined}
      >
        {linkify(text)}
        {overflows && (
          // The faded bottom edge is the toggle, so the whole strip is clickable.
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={cn(
              'absolute inset-x-0 bottom-0 flex cursor-pointer items-end justify-end px-4 pb-2.5 type-small font-medium text-muted-ink transition-[color] duration-(--duration-fast) hover:text-ink',
              collapsed
                ? 'h-20 bg-gradient-to-t from-surface-card from-40% to-transparent'
                : 'h-10',
            )}
          >
            <span className="flex items-center gap-1">
              {open ? 'Show less' : 'Show more'}
              <ChevronDownIcon size={14} className={cn(open && 'rotate-180')} />
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
