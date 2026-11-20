import {GitMergeIcon, LayersIcon, SparklesIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {
  TAB_ACTION as ACTION,
  TAB_ACTION_PRIMARY,
} from '@/components/composer-tab';
import {cn} from '@/lib/utils';

import {FilePath} from './diff-stat';
import type {useCommitFlow} from './use-commit-flow';

/** What `useCommitFlow` is waiting on, with the choices for it. */
export function CommitWarning({
  flow,
  busy,
  className,
}: {
  flow: ReturnType<typeof useCommitFlow>;
  busy: boolean;
  className?: string;
}) {
  const {warning} = flow;
  if (!warning) return null;

  if (warning.kind === 'staged') {
    const n = warning.files.length;

    return (
      <Notice
        className={className}
        icon={<LayersIcon size={12} />}
        title={`${n} other ${n === 1 ? 'file is' : 'files are'} staged already`}
        detail="The agent commits whatever is staged, so these would go into its commit too."
        files={warning.files.map(path => ({path}))}
        actions={
          <>
            <button type="button" className={ACTION} onClick={flow.cancel}>
              Cancel
            </button>
            <button
              type="button"
              className={ACTION}
              disabled={busy}
              title="Unstage them, keeping their changes on disk, and commit only this thread's"
              onClick={() => flow.chooseStaged('unstage')}
            >
              Unstage them
            </button>
            <button
              type="button"
              className={cn(ACTION, TAB_ACTION_PRIMARY)}
              disabled={busy}
              onClick={() => flow.chooseStaged('include')}
            >
              <SparklesIcon size={12} />
              Agent commit all
            </button>
          </>
        }
      />
    );
  }

  const n = warning.files.length;
  const unsplit = warning.files.filter(f => !f.separable).length;

  return (
    <Notice
      className={className}
      icon={<GitMergeIcon size={12} />}
      title={`${n} ${n === 1 ? 'file was' : 'files were'} also changed by other threads`}
      detail={
        unsplit
          ? "Choose what goes into this commit. Where edits can't be split, this thread's edits come with the whole file."
          : 'Choose what goes into this commit.'
      }
      files={warning.files.map(f => ({
        path: f.path,
        meta: (
          <>
            {!f.separable && <Pill tone="warning">can't split</Pill>}
            {f.threads.map(t => (
              <Pill key={t.id}>{t.title}</Pill>
            ))}
          </>
        ),
      }))}
      actions={
        <>
          <button type="button" className={ACTION} onClick={flow.cancel}>
            Cancel
          </button>
          <button
            type="button"
            className={ACTION}
            disabled={busy}
            onClick={() => flow.chooseShared('skip')}
          >
            Leave them out
          </button>
          <button
            type="button"
            className={ACTION}
            disabled={busy}
            onClick={() => flow.chooseShared('all')}
          >
            Include all changes
          </button>
          <button
            type="button"
            className={cn(ACTION, TAB_ACTION_PRIMARY)}
            disabled={busy}
            onClick={() => flow.chooseShared('own')}
          >
            Only this thread's edits
          </button>
        </>
      }
    />
  );
}

function Notice({
  icon,
  title,
  detail,
  files,
  actions,
  className,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  files: {path: string; meta?: ReactNode}[];
  actions: ReactNode;
  className?: string;
}) {
  return (
    // Lined up with the changes bar's row above: same left padding, icon size and gap, so the icons stack.
    <div className={cn('flex flex-col gap-2 py-2.5 pr-2 pl-4', className)}>
      <div className="flex flex-col gap-0.5">
        <p className="flex items-center gap-1.5 font-medium text-ink">
          <span className="flex shrink-0 text-warning-ink">{icon}</span>
          {title}
        </p>
        <p className="pl-[18px] text-pretty text-muted-ink">{detail}</p>
      </div>
      <ul className="ml-[18px] flex max-h-32 flex-col overflow-y-auto rounded-md border border-hairline bg-surface-soft py-1">
        {files.map(f => (
          <li
            key={f.path}
            className="flex min-w-0 items-center gap-2 px-2 py-0.5 text-ink"
          >
            <FilePath path={f.path} />
            {f.meta && (
              <span className="ml-auto flex shrink-0 items-center gap-1">
                {f.meta}
              </span>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-end gap-1">
        {actions}
      </div>
    </div>
  );
}

function Pill({tone, children}: {tone?: 'warning'; children: ReactNode}) {
  return (
    <span
      className={cn(
        'max-w-40 truncate rounded-full px-1.5 py-px text-[11px]',
        tone === 'warning'
          ? 'bg-warning-soft text-warning-ink'
          : 'bg-surface-card text-muted-ink',
      )}
    >
      {children}
    </span>
  );
}
