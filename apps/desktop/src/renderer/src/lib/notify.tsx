import {toast} from 'sonner';

/** Open toasts by message, so a repeat bumps the count on the one showing instead of stacking a copy. */
const open = new Map<string, {id: string | number; count: number}>();

/**
 * A short confirmation in the toast stack. Doing the same thing again while it shows ("Kept in memory" × 3)
 * updates that toast with a count and restarts its timer.
 */
export function notify(message: string): void {
  const prev = open.get(message);
  const count = (prev?.count ?? 0) + 1;
  const forget = () => open.delete(message);

  const id = toast(
    <>
      <span className="min-w-0 truncate">{message}</span>
      {count > 1 && (
        <span className="shrink-0 rounded-(--radius-pill) bg-surface-card px-1.5 type-caption text-[11px]/[16px] text-muted-soft tabular-nums">
          {count}
        </span>
      )}
    </>,
    {id: prev?.id, onDismiss: forget, onAutoClose: forget},
  );

  open.set(message, {id, count});
}
