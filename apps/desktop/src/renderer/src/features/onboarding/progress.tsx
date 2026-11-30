import {cn} from '@/lib/utils';

import {STEP_INFO, type StepId} from './steps';

/** Minimal Linear-style bottom progress dots: current step stretched into a subtle pill. */
export function Progress({
  steps,
  index,
  disabled,
  onSelect,
}: {
  steps: readonly StepId[];
  index: number;
  disabled?: boolean;
  /** Jumping back to an already-visited step is allowed when not busy. */
  onSelect?: (step: StepId) => void;
}) {
  return (
    <ol
      className="flex items-center gap-1.5"
      aria-label={`Step ${Math.max(index, 0) + 1} of ${steps.length}`}
    >
      {steps.map((s, i) => {
        const isCurrent = i === index;
        const isPast = i < index;
        const canJump = Boolean(onSelect && isPast && !disabled);

        return (
          <li key={s} aria-current={isCurrent ? 'step' : undefined}>
            {canJump ? (
              <button
                type="button"
                title={`Back to ${STEP_INFO[s].label}`}
                aria-label={`Go back to ${STEP_INFO[s].label}`}
                onClick={() => onSelect?.(s)}
                className="flex h-5 items-center px-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className="block h-1.5 w-1.5 rounded-full bg-muted-ink transition-colors hover:bg-ink" />
              </button>
            ) : (
              <span
                title={STEP_INFO[s].label}
                className="flex h-5 items-center px-0.5"
              >
                <span
                  className={cn(
                    'block h-1.5 rounded-full transition-all duration-300 ease-(--ease-out)',
                    isCurrent
                      ? 'w-5 bg-ink'
                      : isPast
                        ? 'w-1.5 bg-muted-ink'
                        : 'w-1.5 bg-hairline',
                  )}
                />
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
