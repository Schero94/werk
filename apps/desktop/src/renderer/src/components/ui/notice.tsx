import {XIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {AlertIcon, CheckIcon, InfoIcon, SpinnerIcon} from '@/components/icons';
import {
  TAB_ACTION,
  TAB_ACTION_DANGER,
  TAB_ACTION_OUTLINE,
  TAB_ACTION_PRIMARY,
} from '@/components/composer-tab';
import {cn} from '@/lib/utils';

/** What a notice is about: its icon. `busy` spins, for work still running. */
export type NoticeTone = 'done' | 'info' | 'warning' | 'error' | 'busy';

export interface NoticeAction {
  label: ReactNode;
  onClick: () => void;
  /** The one thing the notice asks for, in the call-to-action colour. Others are outlined. */
  primary?: boolean;
  /** Discards or breaks something: faint red. */
  danger?: boolean;
  /** For a toggle such as Details: whether what it shows is open. */
  expanded?: boolean;
}

export interface NoticeProps {
  tone: NoticeTone;
  /** The headline, in one sentence. */
  title: ReactNode;
  /** Lines under the headline: detail, warnings, what to do. */
  lines?: ReactNode[];
  /** Code under the headline, e.g. an error's message: one line, or all of it when `codeOpen`. */
  code?: string;
  codeOpen?: boolean;
  actions?: NoticeAction[];
  /** The same message again while it shows: how many times. */
  count?: number;
  /** How long it shows, drawn as a sliver along the bottom that runs out; none for a notice that stays. */
  duration?: number;
  onDismiss: () => void;
}

const ICON: Record<Exclude<NoticeTone, 'busy'>, {bg: string; glyph: ReactNode}> =
  {
    done: {bg: 'bg-ink', glyph: <CheckIcon size={12} />},
    info: {bg: 'bg-muted-ink', glyph: <InfoIcon size={12} />},
    warning: {bg: 'bg-muted-ink', glyph: <AlertIcon size={12} />},
    error: {bg: 'bg-danger/15 text-danger', glyph: <AlertIcon size={12} />},
  };

/** Like the changes bar's Review and Commit: outlined, filled for the main one, faint red for a dangerous one. */
const actionClass = (a: NoticeAction) =>
  cn(
    TAB_ACTION,
    '[&_svg]:size-3',
    a.danger
      ? TAB_ACTION_DANGER
      : a.primary
        ? TAB_ACTION_PRIMARY
        : TAB_ACTION_OUTLINE,
  );

/**
 * The app's floating notice, shown top right through `notify()` / `showNotice()` in `@/lib/notify`: an icon, a
 * headline, a few lines of detail and the actions it offers, with a close button.
 */
export function Notice({
  tone,
  title,
  lines = [],
  code,
  codeOpen,
  actions = [],
  count,
  duration,
  onDismiss,
}: NoticeProps) {
  return (
    <div
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
      className="relative w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-hairline-soft bg-surface type-small shadow-lg [-webkit-app-region:no-drag]"
    >
      <div className="flex items-start gap-3 px-4 py-3.5">
        {tone === 'busy' ? (
          <span className="mt-px flex size-5 shrink-0 items-center justify-center text-muted-ink">
            <SpinnerIcon size={14} />
          </span>
        ) : (
          <span
            className={cn(
              'mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-surface',
              ICON[tone].bg,
            )}
          >
            {ICON[tone].glyph}
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex min-w-0 items-center gap-2 font-medium whitespace-normal text-ink">
            <span className="min-w-0">{title}</span>
            {count !== undefined && count > 1 && (
              <span className="shrink-0 rounded-(--radius-pill) bg-surface-card px-1.5 type-caption text-[11px]/[16px] text-muted-soft tabular-nums">
                {count}
              </span>
            )}
          </p>
          {lines.map((line, i) => (
            <p key={i} className="whitespace-normal text-muted-ink">
              {line}
            </p>
          ))}
          {code && (
            <pre
              className={cn(
                'type-code text-[11px] text-muted-ink',
                codeOpen
                  ? 'max-h-48 overflow-auto wrap-break-word whitespace-pre-wrap'
                  : 'truncate',
              )}
            >
              {code}
            </pre>
          )}
          {actions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
              {actions.map((a, i) => (
                <button
                  key={i}
                  type="button"
                  className={actionClass(a)}
                  aria-expanded={a.expanded}
                  onClick={a.onClick}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="-mr-1 flex size-6 shrink-0 cursor-pointer items-center self-center justify-center rounded-full text-muted-ink transition-colors hover:bg-hairline-soft hover:text-ink"
        >
          <XIcon size={13} />
        </button>
      </div>
      {duration !== undefined && Number.isFinite(duration) && (
        // Time left before it goes away; it stops while the pointer is on the notices, as their timers do.
        <div
          className="absolute inset-x-0 bottom-0 h-px origin-left bg-ink/20 [[data-sonner-toaster]:hover_&]:[animation-play-state:paused]"
          style={{animation: `toast-countdown ${duration}ms linear forwards`}}
        />
      )}
    </div>
  );
}
