import type {
  Placement,
  Project,
  ThreadSummary,
  Workspace,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {type ReactNode, useEffect, useState} from 'react';

import {SpinnerIcon} from '@/components/icons';
import {CloudPreviewDialog, CloudSecretsDialog} from '@/features/home';
import {host} from '@/lib/host';
import type {Place} from '@/lib/places';

import {GitNotice} from './git-notice';
import {setSwitchable, useMachineSide} from './machine-side';
import {NewWorktreeDialog} from './new-worktree-dialog';
import {registerNewWorktree} from './new-worktree-request';
import {CloudSetupPlace, type PlaceShared, PlaceTree} from './place-tree';
import {placesSignature, sidebarThreads} from './project-places';
import {useGitActions} from './use-git-actions';
import {useWorktreeStatus} from './use-worktree-status';
import {cloudMenuItems} from './worktree-menu';

/**
 * A git project's places. A thread belongs to a place: Local, the project's own folders, or one of its worktrees; each
 * gets a row with the branch it has checked out and how it stands. A project without git has no places: its own row in
 * the sidebar stands for its folders. Threads aren't listed: a place's row counts them and shows what they need, and
 * the title bar's thread menu lists them.
 */
export function ProjectThreads({
  project,
  workspace,
  open,
  local,
  onOpenThread,
  onOpenConflicts,
  onOpenTerminal,
  onOpenCloudSettings,
}: {
  project: Project;
  workspace: Workspace;
  open: boolean;
  /** Local's git state and a way to read it again, read by the project's row so it knows whether there's git. */
  local: readonly [WorktreeStatus | null, () => Promise<void>];
  onOpenThread?: () => void;
  onOpenConflicts?: (place: Place) => void;
  /** Goes to a place and brings a terminal tab there to the front. */
  onOpenTerminal?: (place: Place) => void;
  /** Opens Settings → Cloud, where the cloud sandbox is set up. */
  onOpenCloudSettings?: () => void;
}): ReactNode {
  /** Opens the conflicts page for Local (null) or a worktree, when the app offers one. */
  const openConflicts = onOpenConflicts
    ? (worktreeId: string | null, placement?: Placement) =>
        onOpenConflicts({
          projectId: project.id,
          worktreeId,
          ...(placement === 'cloud' && {placement}),
        })
    : undefined;

  /** Opens a terminal tab in Local (null) or a worktree, when the app offers them. */
  const openTerminal = onOpenTerminal
    ? (worktreeId: string | null) => () =>
        onOpenTerminal({projectId: project.id, worktreeId})
    : undefined;

  const active = workspace.activeProjectId === project.id;
  const threads = sidebarThreads(workspace, project.id);

  // The place the open thread (or the new thread view) is in: 'local', 'cloud' or a worktree's id.
  const activeThread = active
    ? workspace.threads.find(t => t.id === workspace.activeThreadId)
    : undefined;

  const activePlace = !active
    ? null
    : activeThread
      ? (activeThread.worktreeId ?? activeThread.placement ?? 'local')
      : workspace.activeThreadId === null
        ? (workspace.activeWorktreeId ??
          (workspace.activePlacement === 'cloud' ? 'cloud' : 'local'))
        : null;

  const signature = placesSignature(project, threads);
  const [localStatus, reloadLocal] = local;

  // Cloud's state is read from the project's machine, so only once Cloud is set up.
  const [cloudStatus, reloadCloud] = useWorktreeStatus(
    project.id,
    open && project.cloud?.state === 'ready',
    signature,
    'cloud',
  );

  const git = useGitActions(project, threads, reloadLocal, reloadCloud);
  const {busy, setBusy, notice, setNotice, run, reload} = git;
  /** The machine a new worktree is being named for, or null. */
  const [naming, setNaming] = useState<Placement | null>(null);
  /** The dialog was opened from outside the sidebar (the palette): a new thread opens in the worktree it makes. */
  const [goAfter, setGoAfter] = useState(false);
  const [editingSecrets, setEditingSecrets] = useState(false);
  const [openingPreview, setOpeningPreview] = useState(false);
  /** The worktree whose name is being edited in place. */
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The worktree being removed: its row says so until it's gone (or the removal failed). */
  const [removing, setRemoving] = useState<string | null>(null);
  /** The machine whose places show: this computer's or Cloud's. */
  const [side, setSide] = useMachineSide(project.id);

  // Opening a thread (or starting one) on the other machine brings its side into view, so it's never hidden.
  const activeSide: Placement | null = active
    ? (workspace.threads.find(t => t.id === workspace.activeThreadId)
        ?.placement ??
      (workspace.activeThreadId === null ? workspace.activePlacement : null) ??
      'local')
    : null;

  useEffect(() => {
    if (activeSide) setSide(activeSide === 'cloud' ? 'cloud' : 'local');
  }, [activeSide, workspace.activeThreadId, setSide]);

  // Cloud works on a clone of the project's git repository, so only a git project has a side to switch to.
  const switchable = localStatus?.git === true;

  useEffect(() => {
    setSwitchable(project.id, switchable);
  }, [project.id, switchable]);

  // The palette's "New worktree…" opens this project's dialog, on this computer. Its status is cached, so a folded
  // project still knows it's a git repository.
  useEffect(() => {
    if (!switchable) return;

    return registerNewWorktree(project.id, () => {
      setGoAfter(true);
      setNaming('local');
    });
  }, [project.id, switchable]);

  const newWorktree = naming && (
    <NewWorktreeDialog
      projectId={project.id}
      placement={naming}
      current={(naming === 'cloud' ? cloudStatus : localStatus)?.branch ?? null}
      onClose={() => {
        setNaming(null);
        setGoAfter(false);
      }}
      onCreate={async input => {
        // Errors stay in the dialog, so the user can fix the name or pick another branch.
        // The dialog closes once the worktree exists; refreshing every place's git status can take a while
        // longer (Cloud's especially), so it carries on behind, still holding the git actions that would race it.
        setBusy(true);

        const refresh = () => void reload().finally(() => setBusy(false));

        try {
          const result = await host.createWorktree(project.id, input);
          setNotice({result});

          // From the palette, the user goes on in the new worktree, as the sidebar may be folded or hidden.
          if (goAfter && result.worktreeId)
            void host.newThread(project.id, result.worktreeId);
        } finally {
          refresh();
        }
      }}
    />
  );

  // A folded project still opens its dialog when the palette asks for it.
  if (!open) return newWorktree;

  /** The project's first folder: Local's path, where its terminal opens. */
  const folder = project.sources.find(a => a.kind === 'folder')?.path ?? null;

  const shared: PlaceShared = {
    project,
    threads,
    git,
    placeOf: (key: string, own: ThreadSummary[]) => ({
      active: activePlace === key,
      onOpenThread,
      threads: own,
      jobs: workspace.gitJobs.filter(
        j =>
          j.projectId === project.id &&
          (key === 'local' || key === 'cloud'
            ? j.worktreeId === null && j.placement === key
            : j.worktreeId === key),
      ),
    }),
    openConflicts,
    onNewWorktree: setNaming,
  };

  const tree = (pl: Placement) => (
    <PlaceTree
      key={pl}
      shared={shared}
      placement={pl}
      status={pl === 'local' ? localStatus : cloudStatus}
      folder={folder}
      openTerminal={openTerminal}
      cloudItems={cloudMenuItems({
        project,
        busy,
        onOpenPreview: () => setOpeningPreview(true),
        onEditSecrets: () => setEditingSecrets(true),
        onOpenCloudSettings,
        onError: error => setNotice({error}),
      })}
      renaming={renaming}
      onRenaming={setRenaming}
      removing={removing}
      onRemoving={setRemoving}
    />
  );

  // Cloud works on a clone of the project's git repository, so a project without one has no Cloud. Until it's set up
  // it's one row: a new thread there opens the page that sets it up.
  const cloudNodes =
    localStatus?.git !== true ? null : project.cloud?.state === 'ready' ? (
      tree('cloud')
    ) : (
      <CloudSetupPlace
        key="cloud"
        shared={shared}
        cloudAvailable={workspace.placements.includes('cloud')}
        onOpenCloudSettings={onOpenCloudSettings}
      />
    );

  const nodes = !switchable || side === 'local' ? tree('local') : cloudNodes;

  return (
    <div className="space-y-1">
      <div aria-busy={busy}>
        {nodes}
        {/* A worktree being removed says so on its own row. */}
        {busy && !removing && (
          <div
            role="status"
            className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-ink"
          >
            <SpinnerIcon size={12} />
            Working…
          </div>
        )}
      </div>

      {editingSecrets && (
        <CloudSecretsDialog
          project={project}
          onClose={() => setEditingSecrets(false)}
        />
      )}

      {openingPreview && (
        <CloudPreviewDialog
          project={project}
          onClose={() => setOpeningPreview(false)}
        />
      )}

      {newWorktree}

      {notice && (
        <GitNotice
          notice={notice}
          onDismiss={gone => setNotice(n => (n === gone ? null : n))}
          onResolve={
            notice.inLocal || notice.worktreeId
              ? () =>
                  void git.askAgent(
                    notice.inLocal ? null : (notice.worktreeId ?? null),
                    notice.placement ?? 'local',
                  )
              : undefined
          }
          onResolveManually={
            openConflicts && (notice.inLocal || notice.worktreeId)
              ? () => {
                  openConflicts(
                    notice.inLocal ? null : (notice.worktreeId ?? null),
                    notice.placement,
                  );

                  setNotice(null);
                }
              : undefined
          }
          onFix={
            notice.result?.blocked && notice.again
              ? () => {
                  const blocked = notice.result?.blocked;
                  const again = notice.again;
                  if (!blocked || !again) return;
                  void run(
                    () => again.run(blocked),
                    notice.worktreeId,
                    notice.inLocal,
                    again,
                    notice.placement,
                  );
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
