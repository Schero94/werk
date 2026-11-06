import {LinkIcon} from 'lucide-react';

import {cn} from '@/lib/utils';

/**
 * A short label for a link: its page title when known, else the domain and a short path, e.g. `eu.hex.tech/…/logic`.
 * The full URL is never replaced in what's sent or stored; this only changes how it's shown.
 */
export function linkLabel(url: string, title?: string): string {
  if (title?.trim()) return title.trim();
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return url;
  }

  const host = parsed.hostname.replace(/^www\./, '');
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return host;
  let last = segments[segments.length - 1] ?? '';

  try {
    last = decodeURIComponent(last);
  } catch {
    // Keep the raw segment.
  }

  if (last.length > 28) last = `${last.slice(0, 27)}…`;

  return segments.length === 1 ? `${host}/${last}` : `${host}/…/${last}`;
}

/** Classes shared by the chip in sent messages and the one built in the composer, so both look the same. */
export const linkChipClass = {
  root: 'group/chip relative inline-flex max-w-full cursor-pointer items-baseline gap-1 rounded-[6px] bg-blue-500/10 px-1.5 align-baseline text-blue-600 no-underline transition-colors duration-(--duration-fast) hover:bg-blue-500/15 dark:text-blue-400',
  icon: 'inline-block shrink-0 -translate-y-px self-center opacity-80',
  label:
    'truncate underline decoration-blue-500/50 decoration-1 underline-offset-[3px]',
  arrow: 'shrink-0 text-[0.85em]',
};

/** An "L2" link chip in a sent message: icon, underlined short label and ↗; hover shows the URL, click opens it. */
export function LinkChip({url, title}: {url: string; title?: string}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={url}
      className={linkChipClass.root}
    >
      <LinkIcon size={12} className={linkChipClass.icon} aria-hidden />
      <span className={cn(linkChipClass.label)}>{linkLabel(url, title)}</span>
      <span className={linkChipClass.arrow} aria-hidden>
        ↗
      </span>
    </a>
  );
}
