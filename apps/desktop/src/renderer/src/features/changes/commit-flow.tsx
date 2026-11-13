import type {MessageIntent} from '@n8n-loop/protocol';
import type {SharedChoice} from '@n8n-loop/protocol/host-api/inputs';
import type {SharedFile} from '@n8n-loop/protocol/host-api/types';
import {GitMergeIcon, LayersIcon, SparklesIcon} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {
  TAB_ACTION as ACTION,
  TAB_ACTION_PRIMARY,
} from '@/components/composer-tab';
import {commitRequest} from '@/lib/commit-message';
import {cn} from '@/lib/utils';

import {FilePath} from './diff-stat';
import type {GitActions} from './use-git-state';

type Action = {kind: 'commit'; message: string} | {kind: 'agent'};

type Warning =
  /** Files other threads changed too, before a commit; only when the project asks for it. */
  | {kind: 'shared'; action: Action; files: SharedFile[]}
  /** Changes staged before an agent commit, which its plain `git commit` would take too. */
  | {kind: 'staged'; shared: SharedChoice; files: string[]};

/**
 * Committing, by hand or by the agent. When the project asks for it, files other threads changed too are listed first,
 * and the commit waits for the user to say what to do with them; otherwise only this thread's edits to them go in.
 * An agent commit also waits when other changes are staged already, as the agent's commit would take them.
 */
export function useCommitFlow(
  git: GitActions,
  onAskAgent: (message: {text: string; intent: MessageIntent}) => void,
  onDone: () => void,
) {
  const [warning, setWarning] = useState<Warning | null>(null);

  const askAgent = async (
    shared: SharedChoice,
    others?: 'include' | 'unstage',
  ) => {
    const result = await git.stageForAgent(shared, others);
    if (!result) return;
    if (result.otherStaged.length)
      return setWarning({kind: 'staged', shared, files: result.otherStaged});
    onAskAgent(commitRequest(result.staged));
    onDone();
  };

  const run = async (action: Action, shared: SharedChoice) => {
    if (action.kind === 'agent') return askAgent(shared);
    if (await git.commit(action.message, shared)) onDone();
  };

  const start = async (action: Action) => {
    setWarning(null);

    if (git.warnShared) {
      const files = await git.sharedChanges();
      if (files.length) return setWarning({kind: 'shared', action, files});
    }

    await run(action, 'own');
  };

  return {
    warning,
    commit: (message: string) => start({kind: 'commit', message}),
    agentCommit: () => start({kind: 'agent'}),
    cancel: () => setWarning(null),
    /** Goes ahead with the user's choice for the files other threads changed too. */
    chooseShared: (choice: SharedChoice) => {
      if (warning?.kind !== 'shared') return;
      setWarning(null);
      void run(warning.action, choice);
    },
    /** Goes ahead with the agent commit, keeping the changes staged before in it or unstaging them. */
    chooseStaged: (others: 'include' | 'unstage') => {
      if (warning?.kind !== 'staged') return;
      setWarning(null);
      void askAgent(warning.shared, others);
    },
  };
}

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
