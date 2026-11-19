import type {
  GitJobOutcome,
  Placement,
  Project,
  ThreadSummary,
  WorktreeResult,
} from '@n8n-loop/protocol/host-api/types';
import {type Dispatch, type SetStateAction, useEffect, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

import type {Again, Notice} from './git-notice';

/** Runs a git action: marks the project busy, shows its result as a notice, and reads git again after. */
export type Run = (
  fn: () => Promise<WorktreeResult>,
  worktreeId?: string | null,
  inLocal?: boolean,
  again?: Again,
  placement?: Placement,
) => Promise<void>;

export interface GitActions {
  /** A git change (worktree create/remove, switch, merge…) is running. Only the actions that would race it are
   * disabled; threads and the rest of the sidebar stay usable. */
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** The last git result, shown as a notice. */
  notice: Notice | null;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  run: Run;
  /** Reads every place's git state again. */
  reload: () => Promise<unknown>;
  /** Goes to a worktree: its latest thread, or a new one there when it has none. */
  goTo: (worktreeId: string) => Promise<void>;
  /** Opens a thread where the conflicts are (a worktree, or a main checkout with null) and asks the agent to fix them. */
  askAgent: (worktreeId: string | null, placement: Placement) => Promise<void>;
  /** Pulls a main checkout's branch; if git fails, hands the error to the agent in a new thread there. */
  pullLocal: (branch: string, placement: Placement) => Promise<void>;
  /** Hands a git job in a main checkout to the agent, in a new thread there. */
  askAgentHere: (placement: Placement, text: string) => Promise<void>;
  /** Checks a branch out in a main checkout; if git refuses (a clash with uncommitted work…), the agent takes over. */
  switchLocal: (
    placement: Placement,
    branch: string,
    repo?: string,
    create?: boolean,
  ) => Promise<void>;
}

/** The git actions a project's places offer, and the busy state and result notice they share. */
export function useGitActions(
  project: Project,
  /** The project's threads, for where to send the agent. */
  threads: ThreadSummary[],
  reloadLocal: () => Promise<void>,
  reloadCloud: () => Promise<void>,
): GitActions {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const reload = () => Promise.all([reloadLocal(), reloadCloud()]);

  const run: Run = async (
    fn,
    worktreeId = null,
    inLocal = false,
    again,
    placement = 'local',
  ) => {
    setBusy(true);

    try {
      setNotice({result: await fn(), worktreeId, inLocal, again, placement});
    } catch (err) {
      setNotice({error: ipcErrorMessage(err)});
    } finally {
      await reload();
      setBusy(false);
    }
  };

  // A queued git change ran: its result shows like any git action's, with the same ways through a block or conflicts.
  useEffect(
    () =>
      host.onGitJobFinished(({job, result, error}: GitJobOutcome) => {
        if (job.projectId !== project.id) return;
        const {worktreeId, placement} = job;
        const sync = (commit: boolean) =>
          worktreeId
            ? host.syncWorktree(project.id, worktreeId, {
                strategy: 'merge',
                commit,
              })
            : host.syncCurrent(
                project.id,
                {strategy: 'merge', commit},
                placement,
              );

        setNotice(
          error !== null || !result
            ? {error: error ?? 'The git change failed.'}
            : {
                result,
                worktreeId,
                inLocal: worktreeId === null,
                placement,
                ...(job.kind === 'update' && {
                  again: {verb: 'update', run: b => sync(b.commit)},
                }),
              },
        );

        void reload();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload reads the latest status hooks
    [project.id],
  );

  const goTo = async (worktreeId: string) => {
    const own = threads.filter(t => t.worktreeId === worktreeId);
    const latest = own.reduce<ThreadSummary | null>(
      (a, t) => (!a || t.updatedAt > a.updatedAt ? t : a),
      null,
    );

    if (latest) await host.openThread(latest.id);
    else await host.newThread(project.id, worktreeId);
  };

  const askAgent = async (worktreeId: string | null, pl: Placement) => {
    const latest = threads.find(
      t =>
        t.worktreeId === worktreeId &&
        (worktreeId !== null || t.placement === pl),
    );

    if (latest) await host.openThread(latest.id);
    else await host.newThread(project.id, worktreeId ?? undefined, pl);
    await host.sendMessage({
      text: "A merge or rebase here hit conflicts. Resolve them: look at `git status`, fix each conflicted file, stage them and finish the merge or rebase. Don't discard either side's changes without saying so.",
      attachments: [],
    });

    setNotice(null);
  };

  const pullLocal = async (branch: string, pl: Placement) => {
    const main = pl === 'cloud' ? 'Cloud' : 'Local';
    setBusy(true);
    let problem: string | null = null;

    try {
      const result = await host.pullCurrent(project.id, pl);
      const warnings = result.warnings ?? [];
      if (warnings.length && !result.conflicts?.length)
        problem = warnings.join('\n\n');
      else setNotice({result, worktreeId: null, inLocal: true, placement: pl});
    } catch (err) {
      problem = ipcErrorMessage(err);
    } finally {
      await reload();
      setBusy(false);
    }

    if (problem === null) return;
    setNotice(null);
    await host.newThread(project.id, undefined, pl);
    await host.sendMessage({
      text: [
        `Pulling \`${branch}\` in ${main} (\`git pull --rebase --autostash\`) failed:`,
        '```',
        problem,
        '```',
        'Work out why and get the branch up to date with its remote. If it needs a merge or rebase, or anything that could drop local or remote commits, explain the options and ask before doing it.',
      ].join('\n'),
      attachments: [],
    });
  };

  const askAgentHere = async (pl: Placement, text: string) => {
    setNotice(null);
    await host.newThread(project.id, undefined, pl);
    await host.sendMessage({text, attachments: []});
  };

  const switchLocal = async (
    pl: Placement,
    branch: string,
    repo?: string,
    create?: boolean,
  ) => {
    const main = pl === 'cloud' ? 'Cloud' : 'Local';
    setBusy(true);
    let problem: string | null = null;

    try {
      const result = await host.checkoutLocal(
        project.id,
        branch,
        pl,
        repo,
        create,
      );

      setNotice({result, worktreeId: null, inLocal: false, placement: pl});
    } catch (err) {
      problem = ipcErrorMessage(err);
    } finally {
      await reload();
      setBusy(false);
    }

    if (problem === null) return;
    await askAgentHere(
      pl,
      [
        `Switching ${main} to \`${branch}\` (\`git checkout ${create ? '-b ' : ''}${branch}\`) failed:`,
        '```',
        problem,
        '```',
        `Work out why, then lay out the ways to get ${main} onto \`${branch}\` (e.g. stash the changes, commit them, or bring them along and resolve the clash) and ask which I want before doing anything that could lose work. Then do it.`,
      ].join('\n'),
    );
  };

  return {
    busy,
    setBusy,
    notice,
    setNotice,
    run,
    reload,
    goTo,
    askAgent,
    pullLocal,
    askAgentHere,
    switchLocal,
  };
}
