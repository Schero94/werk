import type {
  BranchStatus,
  MergeBlocked,
  Placement,
  Project,
  ThreadSummary,
  Worktree,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowDownToLineIcon,
  CloudIcon,
  CopyIcon,
  FolderOpenIcon,
  GitMergeIcon,
  GlobeIcon,
  KeyRoundIcon,
  LaptopIcon,
  LayersIcon,
  RefreshCwIcon,
} from 'lucide-react';
import type {ReactNode} from 'react';

import {ComposeIcon, PencilIcon, PlusIcon, TrashIcon} from '@/components/icons';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {host, local as localApi} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {dismissNotice, showNotice} from '@/lib/notify';

import {hasConflicts} from './place-format';
import type {Run} from './use-git-actions';

/** A worktree's menu: new thread, rename, its folder, then its git actions (update, merge, remove). */
export function worktreeMenu({
  project,
  worktree,
  branch,
  base,
  defaultBranch,
  busy,
  ws,
  run,
  own,
  merged,
  blocked,
  placement,
  onRename,
  onRemoving,
  openConflicts,
  openTerminal,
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
  own: ThreadSummary[];
  /** Its work is all in its base, so removing it is the likely next step and comes first. */
  merged: boolean;
  /** It holds the default branch, so nothing can be merged into it until it swaps with Local. */
  blocked: boolean;
  /** The machine it's on. */
  placement: Placement;
  onRename: () => void;
  /** Marks the worktree as being removed (its id), and unmarks it (null) once that's over. */
  onRemoving: (worktreeId: string | null) => void;
  openConflicts?: () => void;
  /** Goes to the worktree and brings a terminal tab there to the front. */
  openTerminal?: () => void;
}): ReactNode {
  const usable = !busy && !worktree.problem;
  const target = defaultBranch ?? 'the default branch';
  const main = placement === 'cloud' ? 'Cloud' : 'Local';
  // Bringing a Cloud worktree's work here: no push to origin, Cloud is left as it is.
  const move = placement === 'cloud' && (
    <DropdownMenuItem
      disabled={!usable}
      onClick={() =>
        void run(
          () => host.openCloudWorktreeLocally(project.id, worktree.id),
          null,
        )
      }
    >
      <LaptopIcon size={13} />
      Bring commits to this computer
    </DropdownMenuItem>
  );

  const remove = (
    <DropdownMenuItem
      variant="destructive"
      disabled={busy}
      onClick={() => {
        const dirty = ws?.dirty ?? 0;
        const threads =
          own.length === 1
            ? 'Its thread is archived'
            : `Its ${own.length} threads are archived`;

        if (
          !confirm(
            `Remove the ${worktree.name} worktree${placement === 'cloud' ? ' from Cloud' : ''}?\n${own.length ? `${threads}. ` : ''}The ${branch} branch is deleted too, unless it has unmerged work.`,
          )
        )
          return;
        const force = dirty > 0;
        if (
          force &&
          !confirm(
            `It has ${dirty} uncommitted ${dirty === 1 ? 'change' : 'changes'} that will be lost. Remove it anyway?`,
          )
        )
          return;
        // Removing deletes the folder and its branch, which can take a while on a big checkout.
        const progress = showNotice({
          tone: 'busy',
          title: 'Removing worktree',
          lines: ['This might take a few seconds'],
          sticky: true,
        });

        onRemoving(worktree.id);

        // The row stays marked until the sidebar has reloaded, so it never looks idle while it's still listed.
        void run(() =>
          host
            .removeWorktree(project.id, worktree.id, {
              threads: 'archive',
              force,
            })
            .finally(() => dismissNotice(progress)),
        ).finally(() => onRemoving(null));
      }}
    >
      <TrashIcon size={13} />
      Remove worktree…
    </DropdownMenuItem>
  );

  return (
    <>
      <DropdownMenuItem
        onClick={() => void host.newThread(project.id, worktree.id)}
        disabled={!!worktree.problem}
      >
        <ComposeIcon size={13} />
        New thread
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onRename}>
        <PencilIcon size={13} />
        Rename
      </DropdownMenuItem>
      {placement === 'local' &&
        placeItems(
          project.id,
          worktree.id,
          worktree.repos[0]?.path ?? null,
          openTerminal,
        )}
      <DropdownMenuSeparator />
      {move}
      {move && <DropdownMenuSeparator />}
      {merged && (
        <>
          {remove}
          <DropdownMenuSeparator />
        </>
      )}
      {openConflicts && ws && hasConflicts(ws) && (
        <DropdownMenuItem onClick={openConflicts}>
          <GitMergeIcon size={13} />
          Resolve conflicts…
        </DropdownMenuItem>
      )}
      {base && (
        <DropdownMenuItem
          disabled={!usable || ws?.behind === 0}
          onClick={() => {
            const sync = (commit: boolean) =>
              host.syncWorktree(project.id, worktree.id, {
                strategy: 'merge',
                commit,
              });

            void run(
              () => sync(false),
              worktree.id,
              false,
              {
                verb: 'update',
                run: b => sync(b.commit),
              },
              placement,
            );
          }}
        >
          <RefreshCwIcon size={13} />
          Update from {base}
          {ws?.behind ? ` (${ws.behind} new)` : ''}
        </DropdownMenuItem>
      )}
      {!blocked && (
        <DropdownMenuItem
          // `ahead` is counted against the worktree's base, which some worktrees don't have, so only trust a known zero.
          disabled={!usable || (!!base && ws?.ahead === 0)}
          onClick={() => {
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

            void run(
              () => merge({commit: false, switchTo: null}),
              worktree.id,
              true,
              {
                verb: 'merge',
                run: merge,
              },
              placement,
            );
          }}
        >
          <GitMergeIcon size={13} />
          Merge into {target}
        </DropdownMenuItem>
      )}
      {!merged && (
        <>
          <DropdownMenuSeparator />
          {remove}
        </>
      )}
    </>
  );
}

/**
 * A main checkout's menu (Local's, or Cloud's): new thread or worktree, pull, its folder or Cloud's own items, then
 * resolving conflicts, and updating from and merging into its base when it's on another branch.
 */
export function mainMenu({
  project,
  placement,
  status,
  branch,
  base,
  busy,
  run,
  mergeBlocked,
  folder,
  openTerminal,
  cloudItems,
  openConflicts,
  onNewThread,
  onNewWorktree,
  onPull,
}: {
  project: Project;
  placement: Placement;
  status: WorktreeStatus | null;
  /** Its branch; null while detached. */
  branch: string | null;
  /** What it updates from and merges into: the default branch, unless it's on it. */
  base: string | null;
  busy: boolean;
  run: Run;
  /** A worktree holds the default branch, so nothing can be merged into it yet. */
  mergeBlocked: boolean;
  /** Local's folder, for its folder items. */
  folder: string | null;
  openTerminal?: () => void;
  /** Cloud's own items, in place of Local's folder items. */
  cloudItems: ReactNode;
  openConflicts?: () => void;
  onNewThread: () => void;
  onNewWorktree: () => void;
  onPull: (branch: string) => void;
}): ReactNode {
  const pl = placement;
  const main = pl === 'cloud' ? 'Cloud' : 'Local';

  return (
    <>
      <DropdownMenuItem onClick={onNewThread}>
        <ComposeIcon size={13} />
        New thread
      </DropdownMenuItem>
      <DropdownMenuItem disabled={busy} onClick={onNewWorktree}>
        <PlusIcon size={13} />
        New worktree…
      </DropdownMenuItem>
      {branch && (
        <DropdownMenuItem disabled={busy} onClick={() => onPull(branch)}>
          <ArrowDownToLineIcon size={13} />
          Pull {branch}
        </DropdownMenuItem>
      )}
      {pl === 'local' && placeItems(project.id, null, folder, openTerminal)}
      {pl === 'cloud' && cloudItems}
      {openConflicts && status && hasConflicts(status.current) && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={openConflicts}>
            <GitMergeIcon size={13} />
            Resolve conflicts…
          </DropdownMenuItem>
        </>
      )}
      {branch && base && status && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={busy || status.current.behind === 0}
            onClick={() => {
              // Conflicts land in the main checkout, which is where the agent is sent to resolve them.
              const sync = (commit: boolean) =>
                host.syncCurrent(
                  project.id,
                  {
                    strategy: 'merge',
                    commit,
                  },
                  pl,
                );

              void run(
                () => sync(false),
                null,
                true,
                {
                  verb: 'update',
                  run: b => sync(b.commit),
                },
                pl,
              );
            }}
          >
            <RefreshCwIcon size={13} />
            Update from {base}
            {status.current.behind ? ` (${status.current.behind} new)` : ''}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={busy || status.current.ahead === 0 || mergeBlocked}
            onClick={() => {
              if (
                !confirm(
                  `Merge ${branch} into ${base}?\n${main} switches to ${base} for the merge and stays on it.`,
                )
              )
                return;
              const merge = (commit: boolean) =>
                host.mergeCurrent(project.id, {commit}, pl);

              void run(
                () => merge(false),
                null,
                true,
                {
                  verb: 'merge',
                  run: b => merge(b.commit),
                },
                pl,
              );
            }}
          >
            <GitMergeIcon size={13} />
            Merge into {base}
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

/** Cloud's own menu items, where Local has its folder's (terminal, Finder, path). */
export function cloudMenuItems({
  project,
  busy,
  onOpenPreview,
  onEditSecrets,
  onOpenCloudSettings,
  onError,
}: {
  project: Project;
  busy: boolean;
  onOpenPreview: () => void;
  onEditSecrets: () => void;
  onOpenCloudSettings?: () => void;
  onError: (message: string) => void;
}): ReactNode {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        // A server the agent started on the machine, reached through the provider's forwarded URL.
        onClick={onOpenPreview}
      >
        <GlobeIcon size={13} />
        Open preview…
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onEditSecrets}>
        <KeyRoundIcon size={13} />
        Secret files…
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!onOpenCloudSettings}
        onClick={() => onOpenCloudSettings?.()}
      >
        <CloudIcon size={13} />
        Cloud settings
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        disabled={busy}
        onClick={() => {
          if (
            !window.confirm(
              `Reset ${project.name}'s Cloud?\nIts machine, Cloud's checkout and every cloud worktree are deleted, with any work not pushed or brought to this computer. Threads stay, and the next Cloud thread sets it up again.`,
            )
          )
            return;
          void host
            .resetCloud(project.id)
            .catch(err => onError(ipcErrorMessage(err)));
        }}
      >
        <TrashIcon size={13} />
        Reset cloud
      </DropdownMenuItem>
    </>
  );
}

/** A place's folder: a terminal tab in it, shown in the file manager, or its path to paste somewhere. */
function placeItems(
  projectId: string,
  worktreeId: string | null,
  path: string | null,
  openTerminal?: () => void,
) {
  const local = localApi();
  const reveal = () =>
    void local
      ?.openPlace({projectId, worktreeId}, 'reveal')
      .catch(err => alert(ipcErrorMessage(err)));

  const files = host.platform === 'darwin' ? 'Finder' : 'file manager';

  return (
    <>
      <DropdownMenuSeparator />
      {openTerminal && (
        <DropdownMenuItem onClick={openTerminal}>
          <LayersIcon size={13} />
          Open Artefacts
        </DropdownMenuItem>
      )}
      {local && (
        <DropdownMenuItem onClick={reveal}>
          <FolderOpenIcon size={13} />
          Reveal in {files}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        disabled={!path}
        onClick={() => path && void navigator.clipboard.writeText(path)}
      >
        <CopyIcon size={13} />
        Copy path
      </DropdownMenuItem>
    </>
  );
}
