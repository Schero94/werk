import type {ConflictState} from '@n8n-loop/protocol/host-api/types';
import {GitMergeIcon} from 'lucide-react';

import {
  ComposerTab,
  TAB_ACTION,
  TAB_ACTION_PRIMARY,
} from '@/components/composer-tab';
import {cn} from '@/lib/utils';

function operationLabel(state: ConflictState): string | null {
  const ops = new Set(
    state.checkouts.map(c => c.operation).filter(op => op !== null),
  );

  if (ops.size === 0) return null;
  if (ops.size === 1) return ops.values().next().value ?? null;

  return 'merge/rebase';
}

/**
 * A strip above the composer shown whenever the active checkout has merge/rebase conflicts or an unfinished
 * integration, so conflicts are visible even when the Git panel is closed.
 */
export function ConflictTab({
  state,
  count,
  onResolve,
}: {
  state: ConflictState | null;
  count: number;
  onResolve: () => void;
}) {
  if (!state || state.checkouts.length === 0) return null;

  const op = operationLabel(state);

  return (
    <ComposerTab>
      <div className="flex min-h-8 items-center gap-1.5 py-1 pr-2 pl-4">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-ink">
          <GitMergeIcon size={12} className="shrink-0 text-attention" />
          <span className="truncate">
            {count > 0 ? (
              <>
                <span className="font-medium text-ink">
                  {count} {count === 1 ? 'file' : 'files'}
                </span>{' '}
                {count === 1 ? 'has' : 'have'} conflicts
                {op && <span className="text-muted-soft"> · {op} paused</span>}
              </>
            ) : (
              <>
                <span className="font-medium text-ink">
                  {op === 'rebase'
                    ? 'Rebase'
                    : op === 'merge'
                      ? 'Merge'
                      : 'Merge or rebase'}
                </span>{' '}
                ready to finish
              </>
            )}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onResolve}
            className={cn(TAB_ACTION, TAB_ACTION_PRIMARY)}
          >
            {count > 0 ? 'Resolve' : 'Finish'}
          </button>
        </div>
      </div>
    </ComposerTab>
  );
}
