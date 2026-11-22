import type {
  BranchStatus,
  MergeBlocked,
  Placement,
  Project,
  Worktree,
} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowDownToLineIcon,
  GitMergeIcon,
  GitPullRequestArrowIcon,
  type LucideIcon,
  RefreshCwIcon,
} from 'lucide-react';

import {host} from '@/lib/host';

import type {Activity} from './activity-line';
import type {Run} from './use-git-actions';

/**
 * A git action a place offers on its branch: pull it, merge its base in (or rebase onto it), merge it into its base.
 * They live in the place's git popover: Local's branch picker, or a worktree's actions.
 */
export interface PlaceAction {
  key: 'pull' | 'update' | 'rebase' | 'merge';
  label: string;
  icon: LucideIcon;
  /** Muted on the right in the popover, e.g. "3 new". */
  hint?: string;
  /** Why it can't run now, when it can't. */
  blocked?: string;
  act: () => void;
}

const BUSY = 'Another git change is running';

/** What a place's row says while its base is brought in. */
const syncing = (
  at: string,
  strategy: 'merge' | 'rebase',
  base: string,
  place: string,
): Activity =>
  strategy === 'merge'
    ? {
        at,
        text: `Merging from ${base}…`,
        title: `Merging ${base} into ${place}`,
      }
    : {
        at,
        text: `Rebasing onto ${base}…`,
        title: `Rebasing ${place} onto ${base}`,
      };

/** Brings a base's new commits in: `merge` keeps the branch's history, `rebase` replays its commits on top. */
function updates({
  base,
  behind,
  why,
  sync,
}: {
  base: string;
  behind: number | undefined;
  why: string | undefined;
  sync: (strategy: 'merge' | 'rebase') => void;
}): PlaceAction[] {
  const blocked = why ?? (behind === 0 ? `Up to date with ${base}` : undefined);
  const hint = behind ? `${behind} new` : undefined;

  return [
    {
      key: 'update',
      label: `Merge from ${base}`,
      icon: RefreshCwIcon,
      hint,
      blocked,
      act: () => sync('merge'),
    },
    {
      key: 'rebase',
      label: `Rebase onto ${base}`,
      icon: GitPullRequestArrowIcon,
      hint,
      blocked,
      act: () => {
        if (
          !confirm(
            `Rebase onto ${base}?\nThe branch's commits are replayed on top of ${base}, so they get new ids. If it was pushed, the next push needs --force-with-lease.`,
          )
        )
          return;
        sync('rebase');
      },
    },
  ];
}

/** Local's (or Cloud's main checkout's) actions: pull its branch, and merge from, rebase onto and merge into its base. */
export function mainActions({
  project,
  placement: pl,
  status,
  branch,
  base,
  busy,
  run,
  mergeBlocked,
  onPull,
}: {
  project: Project;
  placement: Placement;
  status: BranchStatus | undefined;
  /** Its branch; null while detached. */
  branch: string | null;
  /** What it updates from and merges into: the default branch, unless it's on it. */
  base: string | null;
  busy: boolean;
  run: Run;
  /** A worktree holds the default branch, so nothing can be merged into it yet. */
  mergeBlocked: boolean;
  onPull: (branch: string) => void;
}): PlaceAction[] {
  if (!branch) return [];
  const main = pl === 'cloud' ? 'Cloud' : 'Local';
  const why = busy ? BUSY : undefined;
  const actions: PlaceAction[] = [
    {
      key: 'pull',
      label: `Pull ${branch}`,
      icon: ArrowDownToLineIcon,
      blocked: why,
      act: () => onPull(branch),
    },
  ];

  if (!base || !status) return actions;
  let mergeWhy = why;
  if (!mergeWhy && mergeBlocked)
    mergeWhy = `A worktree has ${base} checked out`;
  if (!mergeWhy && status.ahead === 0)
    mergeWhy = `Nothing to merge into ${base}`;

  actions.push(
    ...updates({
      base,
      behind: status.behind,
      why,
      sync: strategy => {
        // Conflicts land in the main checkout, which is where the agent is sent to resolve them.
        const sync = (commit: boolean) =>
          host.syncCurrent(project.id, {strategy, commit}, pl);

        void run(() => sync(false), {
          activity: syncing(pl, strategy, base, main),
          inLocal: true,
          again: {
            verb: strategy === 'merge' ? 'update' : 'rebase',
            run: b => sync(b.commit),
          },
          placement: pl,
        });
      },
    }),
    {
      key: 'merge',
      label: `Merge into ${base}`,
      icon: GitMergeIcon,
      hint: commits(status.ahead),
      blocked: mergeWhy,
      act: () => {
        if (
          !confirm(
            `Merge ${branch} into ${base}?\n${main} switches to ${base} for the merge and stays on it.`,
          )
        )
          return;
        const merge = (commit: boolean) =>
          host.mergeCurrent(project.id, {commit}, pl);

        void run(() => merge(false), {
          activity: {
            at: pl,
            text: `Merging into ${base}…`,
            title: `Merging ${branch} into ${base} in ${main}`,
          },
          inLocal: true,
          again: {verb: 'merge', run: b => merge(b.commit)},
          placement: pl,
        });
      },
    },
  );

  return actions;
}

/**
 * A worktree's actions: merge from or rebase onto its base, and merge into it. A worktree made from
 * another branch (stacked) merges into that branch; one without a base, or made from a remote one, into the default.
 */
export function worktreeActions({
  project,
  worktree,
  branch,
  base,
  defaultBranch,
  busy,
  ws,
  run,
  blocked,
  placement,
}: {
  project: Project;
  worktree: Worktree;
  /** Its branches, as shown. */
  branch: string;
  base: string | null;
  defaultBranch: string | null;
  busy: boolean;
  ws: BranchStatus | undefined;
  run: Run;
  /** It holds the default branch, so nothing can be merged into it until it swaps with Local. */
  blocked: boolean;
  placement: Placement;
}): PlaceAction[] {
  const why = busy ? BUSY : (worktree.problem ?? undefined);
  // As the host picks it: the base while it's a local branch, which a remote one (`origin/x`) isn't.
  const local = base && !base.startsWith('origin/') ? base : null;
  const target = local ?? defaultBranch ?? 'the default branch';
  const main = placement === 'cloud' ? 'Cloud' : 'Local';
  // Git won't check a branch out twice, so a parent branch open in another worktree can't take the merge in Local.
  const holder = project.worktrees.find(
    w =>
      w.id !== worktree.id &&
      (w.placement ?? 'local') === placement &&
      w.repos.some(r => r.branch === target),
  );

  const actions: PlaceAction[] = [];

  if (base)
    actions.push(
      ...updates({
        base,
        behind: ws?.behind,
        why,
        sync: strategy => {
          const sync = (commit: boolean) =>
            host.syncWorktree(project.id, worktree.id, {strategy, commit});

          void run(() => sync(false), {
            activity: syncing(worktree.id, strategy, base, worktree.name),
            worktreeId: worktree.id,
            again: {
              verb: strategy === 'merge' ? 'update' : 'rebase',
              run: b => sync(b.commit),
            },
            placement,
          });
        },
      }),
    );

  let mergeWhy = why;
  if (!mergeWhy && holder)
    mergeWhy = `${target} is checked out in the ${holder.name} worktree`;
  // `ahead` is counted against the worktree's base, so it only counts toward the target when that's the base.
  if (!mergeWhy && target === base && ws?.ahead === 0)
    mergeWhy = `Nothing to merge into ${target}`;

  if (!blocked)
    actions.push({
      key: 'merge',
      label: `Merge into ${target}`,
      icon: GitMergeIcon,
      hint: target === base ? commits(ws?.ahead ?? 0) : undefined,
      blocked: mergeWhy,
      act: () => {
        if (
          !confirm(
            `Merge ${branch} into ${target}?\nThe merge happens in ${main}. Then ${worktree.name} is removed and its threads move to ${main}.`,
          )
        )
          return;
        const merge = (b: MergeBlocked) =>
          host.mergeWorktree(project.id, worktree.id, {
            commit: b.commit,
            switchMain: b.switchTo !== null,
          });

        void run(() => merge({commit: false, switchTo: null}), {
          activity: {
            at: worktree.id,
            text: `Merging into ${target}…`,
            title: `Merging ${branch} into ${target} in ${main}`,
          },
          worktreeId: worktree.id,
          inLocal: true,
          again: {verb: 'merge', run: merge},
          placement,
        });
      },
    });

  return actions;
}

const commits = (n: number) =>
  n ? `${n} ${n === 1 ? 'commit' : 'commits'}` : undefined;
