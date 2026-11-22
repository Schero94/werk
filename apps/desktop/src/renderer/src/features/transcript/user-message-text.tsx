import {ChevronDownIcon} from 'lucide-react';
import {
  Fragment,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {LinkChip} from '@/components/link-chip';
import {copyWithUrls, useChipSelection} from '@/components/link-chips';
import {cn} from '@/lib/utils';

/** Height a user message is cut to before it fades out behind "Show more" (about 10 lines). */
const COLLAPSED_PX = 240;

const URL_RE = /https?:\/\/[^\s<>"'`]+/g;
const CHIP_RE = /https?:\/\/[^\s<>"'`]+|\[Image (\d+)\]/g;

/** Draws the chip for `[Image n]` (1-based), or null when the message has no such image. */
export type RenderImageChip = (n: number) => ReactNode | null;

/** Splits text into plain runs, clickable links (opened in the system browser) and `[Image n]` image chips. */
function linkify(text: string, renderImage?: RenderImageChip): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;

  for (const match of text.matchAll(renderImage ? CHIP_RE : URL_RE)) {
    const start = match.index ?? 0;

    if (match[1]) {
      const chip = renderImage?.(Number(match[1]));
      if (!chip) continue;
      if (start > last) out.push(text.slice(last, start));
      out.push(<Fragment key={start}>{chip}</Fragment>);
      last = start + match[0].length;
      continue;
    }

    // Trailing punctuation usually ends the sentence, not the URL.
    const url = match[0].replace(/[.,;:!?)\]}]+$/, '');
    if (start > last) out.push(text.slice(last, start));
    out.push(<LinkChip key={start} url={url} />);

    last = start + url.length;
  }

  if (last < text.length) out.push(text.slice(last));

  return out;
}

/** A sent user message's text bubble; long ones collapse behind a fade that is itself the "Show more" toggle. */
export function UserMessageText({
  text,
  renderImage,
  tone,
}: {
  text: string;
  renderImage?: RenderImageChip;
  /** `accent`: the app's accent colour, as in a bot's conversation, where the bot's bubbles are the grey ones. */
  tone?: 'accent';
}) {
  const accent = tone === 'accent';
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);
  useChipSelection(ref);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure the full text height, so the bubble's width changes (window resize) re-decide it. The observer's first
    // report comes after layout and before paint, so the bubble never shows uncollapsed, and opening a thread doesn't
    // force a layout per message.
    const measure = () => setOverflows(el.scrollHeight > COLLAPSED_PX + 24);
    const observer = new ResizeObserver(measure);
    observer.observe(el);

    return () => observer.disconnect();
  }, []);

  const collapsed = overflows && !open;

  return (
    <div className="flex max-w-full flex-col items-end">
      <div
        ref={ref}
        className={cn(
          'relative max-w-full overflow-hidden rounded-[20px] rounded-br-[6px] px-4 py-2.5 whitespace-pre-wrap wrap-anywhere',
          accent
            ? 'bg-cta text-on-cta'
            : 'bg-surface-card text-ink dark:bg-surface-strong',
          overflows && 'pb-10',
        )}
        style={collapsed ? {maxHeight: COLLAPSED_PX} : undefined}
        onCopy={copyWithUrls}
      >
        {linkify(text, renderImage)}
        {overflows && (
          // The faded bottom edge is the toggle, so the whole strip is clickable.
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={cn(
              'absolute inset-x-0 bottom-0 flex cursor-pointer items-end justify-end px-4 pb-2.5 type-small font-medium transition-[color] duration-(--duration-fast)',
              accent
                ? 'text-on-cta/80 hover:text-on-cta'
                : 'text-muted-ink hover:text-ink',
              collapsed
                ? cn(
                    'h-20 bg-gradient-to-t from-40% to-transparent',
                    accent
                      ? 'from-cta'
                      : 'from-surface-card dark:from-surface-strong',
                  )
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
