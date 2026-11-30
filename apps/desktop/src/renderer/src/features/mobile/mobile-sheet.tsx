import {XIcon} from 'lucide-react';
import {type ReactNode, useEffect} from 'react';
import {createPortal} from 'react-dom';

import {cn} from '@/lib/utils';

/**
 * A Linear-style mobile bottom sheet: calm surface, hairline border, crisp header,
 * backdrop scrim, and safe-area padding. Used for pickers, Git/Source Control,
 * Workspace tools, and Artifact/Code Guide navigation on <768px viewports.
 */
export function MobileSheet({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  tall = false,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  headerRight?: ReactNode;
  /** Near full-height sheet for rich tools like Source Control, Files, or Versions. */
  tall?: boolean;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="Close sheet"
        onClick={onClose}
        className="absolute inset-0 animate-in bg-black/40 duration-150 fade-in-0 supports-backdrop-filter:backdrop-blur-[1px]"
      />
      <div
        className={cn(
          'relative z-10 flex w-full animate-in flex-col overflow-hidden rounded-t-[16px] border-t border-hairline bg-surface shadow-(--shadow-lg) duration-200 ease-out slide-in-from-bottom-4',
          tall ? 'h-[88dvh]' : 'max-h-[82dvh]',
          'pb-[env(safe-area-inset-bottom)]',
          className,
        )}
      >
        <div className="flex shrink-0 justify-center pt-2 pb-1">
          <span className="h-1 w-9 rounded-full bg-hairline-strong/60" />
        </div>
        <div className="flex shrink-0 items-center gap-2 border-b border-hairline-soft px-4 pt-1 pb-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate type-small font-medium text-ink">
              {title}
            </div>
            {subtitle && (
              <div className="truncate type-caption text-muted-ink">
                {subtitle}
              </div>
            )}
          </div>
          {headerRight}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink"
          >
            <XIcon size={16} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
