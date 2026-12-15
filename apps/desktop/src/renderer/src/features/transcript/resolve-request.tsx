import {CheckIcon, GitMergeIcon} from 'lucide-react';
import {useId, useState} from 'react';

import {SpinnerIcon} from '@/components/icons';

import {Folder} from './commit-request';
import {byFolder, requestLinkClass as linkClass} from './file-groups';
import type {ResolveOutcome} from './resolve-outcomes';

/**
 * A conflict-resolution request in the same outer-card + inset-panel frame as `CommitRequestCard`: a header saying
 * where the resolution stands, and an inset panel with live progress or outcome and the conflicted files behind
 * "Show files".
 */
export function ResolveRequestCard({
  paths,
  operation,
  outcome,
  running,
}: {
  paths: string[];
  operation?: 'merge' | 'rebase';
  outcome?: ResolveOutcome;
  /** Whether the thread is still working, so a request without an outcome yet is in progress rather than abandoned. */
  running: boolean;
}) {
  const id = useId();
  const [files, setFiles] = useState(false);
  const status = outcome?.status ?? 'pending';
  const op = outcome?.operation ?? operation;
  const waiting = status === 'pending' && running;
  const groups = byFolder(paths);
  const fileCount = `${paths.length} ${paths.length === 1 ? 'file' : 'files'}`;
  const count =
    paths.length === 0
      ? null
      : groups.length > 1
        ? `${fileCount} in ${groups.length} folders`
        : fileCount;

  const title =
    status === 'resolved'
      ? op === 'rebase'
        ? 'Rebase conflicts resolved'
        : op === 'merge'
          ? 'Merge conflicts resolved'
          : 'Conflicts resolved'
      : status === 'aborted'
        ? op === 'rebase'
          ? 'Rebase aborted'
          : op === 'merge'
            ? 'Merge aborted'
            : 'Resolution aborted'
        : status === 'failed'
          ? 'Conflict resolution failed'
          : op === 'rebase'
            ? 'Resolve rebase conflicts'
            : op === 'merge'
              ? 'Resolve merge conflicts'
              : 'Resolve conflicts';

  const detail =
    status === 'resolved'
      ? op === 'rebase'
        ? 'Resolved conflicts and finished the rebase.'
        : op === 'merge'
          ? 'Resolved conflicts and finished the merge.'
          : 'Resolved conflicts and finished.'
      : status === 'aborted'
        ? op === 'rebase'
          ? 'The rebase was aborted.'
          : op === 'merge'
            ? 'The merge was aborted.'
            : 'Conflict resolution was aborted.'
        : status === 'failed'
          ? 'Conflicts could not be resolved.'
          : 'Conflicts were not resolved.';

  const thinking =
    op === 'rebase'
      ? 'Resolving rebase conflicts…'
      : op === 'merge'
        ? 'Resolving merge conflicts…'
        : 'Resolving conflicts…';

  return (
    <div className="w-[480px] max-w-full overflow-hidden rounded-[16px] rounded-br-[6px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-2">
        <GitMergeIcon size={14} className="shrink-0 text-muted-ink" />
        <span className="min-w-0 type-small font-medium text-ink">{title}</span>
        {count && (
          <span className="type-caption text-muted-ink">· {count}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-2 type-caption text-muted-soft">
          {outcome?.hash ? (
            <span className="inline-flex h-5 items-center rounded-full border border-hairline-soft bg-surface px-2 font-mono text-[11.5px] text-muted-ink">
              {outcome.hash}
            </span>
          ) : status === 'resolved' ? (
            <CheckIcon size={13} className="text-muted-ink" />
          ) : (
            waiting && <SpinnerIcon size={12} />
          )}
        </span>
      </div>

      <div className="mx-2 mb-2 flex flex-col gap-2.5 rounded-[12px] border border-hairline-soft bg-surface px-3 py-2.5">
        {waiting ? (
          <p className="type-small text-muted-ink">
            <span className="animate-thinking">{thinking}</span>
          </p>
        ) : (
          <p
            className={
              status === 'resolved'
                ? 'type-small font-medium text-pretty text-ink'
                : 'type-small text-muted-ink'
            }
          >
            {detail}
          </p>
        )}

        {files && paths.length > 0 && (
          <div
            id={`${id}-files`}
            className="-mx-1 max-h-[280px] overflow-y-auto rounded-[8px] border border-hairline-soft bg-surface-card/60 py-1"
          >
            {groups.map(([dir, names]) => (
              <Folder key={dir} dir={dir} names={names} />
            ))}
          </div>
        )}

        {paths.length > 0 && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-expanded={files}
              aria-controls={`${id}-files`}
              onClick={() => setFiles(f => !f)}
              className={linkClass}
            >
              {files ? 'Hide files' : `Show ${fileCount}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
