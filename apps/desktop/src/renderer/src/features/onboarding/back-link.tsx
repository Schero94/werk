import {ArrowLeftIcon} from 'lucide-react';

/**
 * The way back to the previous step of setup: a small link above the step's title. It sits in the space above the
 * title rather than taking its own, so titles stay at the same height on every step.
 */
export function BackLink({
  onClick,
  disabled,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="-mt-9 mb-4 -ml-1 flex h-5 items-center gap-1 self-start rounded px-1 type-caption text-muted-ink transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
    >
      <ArrowLeftIcon className="size-3.5" /> Back
    </button>
  );
}
