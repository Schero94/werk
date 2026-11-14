import {toast} from 'sonner';

import {
  Notice,
  type NoticeProps,
  type NoticeTone,
} from '@/components/ui/notice';

export type {NoticeAction, NoticeTone} from '@/components/ui/notice';

export interface NoticeOptions extends Omit<
  NoticeProps,
  'onDismiss' | 'duration'
> {
  /** Showing again with the same id updates that notice in place instead of adding another. */
  id?: string | number;
  /** Stays until dismissed. */
  sticky?: boolean;
  /** How long it shows when not sticky; 4s by default. */
  duration?: number;
  /** Called once it goes, whether dismissed, timed out or replaced by `dismissNotice`. */
  onDismiss?: () => void;
}

const DURATION = 4000;

/** Shows a notice top right, or updates the one with the same id. Returns its id. */
export function showNotice({
  id,
  sticky,
  duration = DURATION,
  onDismiss,
  ...props
}: NoticeOptions): string | number {
  const time = sticky ? Infinity : duration;

  return toast.custom(
    tid => (
      <Notice
        {...props}
        duration={sticky ? undefined : duration}
        onDismiss={() => toast.dismiss(tid)}
      />
    ),
    {id, duration: time, onDismiss, onAutoClose: onDismiss},
  );
}

export function dismissNotice(id: string | number): void {
  toast.dismiss(id);
}

/** Open notices by message, so a repeat bumps the count on the one showing instead of stacking a copy. */
const open = new Map<string, {id: string | number; count: number}>();

/**
 * A short message in the notices ("Kept in memory"). Doing the same thing again while it shows ("Kept in memory" × 3)
 * updates that notice with a count. Pass `error` for something that went wrong.
 */
export function notify(message: string, tone: NoticeTone = 'done'): void {
  const key = `${tone}\0${message}`;
  const prev = open.get(key);
  const count = (prev?.count ?? 0) + 1;

  const id = showNotice({
    id: prev?.id,
    tone,
    title: message,
    count,
    duration: tone === 'error' ? 8000 : DURATION,
    onDismiss: () => open.delete(key),
  });

  open.set(key, {id, count});
}
