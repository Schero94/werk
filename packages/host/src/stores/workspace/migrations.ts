import {migrateLegacySources, type StoredWorktree} from '../../sources';
import type {
  Selection,
  StoredProject,
  StoredThreadMeta,
  ThreadMeta,
  WorkspaceData,
} from './types';

/**
 * 1 (absent) stored `folders` on projects; 2 stores `artifacts`; 3 drops the branch each thread was tied to;
 * 4 renames `artifacts` to `sources`.
 */
export const WORKSPACE_VERSION = 4;

/** workspace.json as it's written. */
export interface StoredWorkspace extends Selection {
  version: number;
  projects: StoredProject[];
  threads: StoredThreadMeta[];
}

/** Brings a file an older copy of the app wrote up to WORKSPACE_VERSION. */
export function migrateWorkspace(data: StoredWorkspace): StoredWorkspace {
  const projects = data.projects.map(p => {
    const legacy = p as StoredProject & {
      folders?: {name: string; path: string}[];
      artifacts?: StoredProject['sources'];
      showing?: unknown;
      folderBranch?: unknown;
    };

    const {
      folders: _,
      artifacts: _a,
      showing: _s,
      folderBranch: _f,
      ...rest
    } = legacy;

    const worktrees = rest.worktrees?.map(w => {
      // Worktrees used to record how they were made, and a branch to send the project folder back to.
      const {origin: _o, ...kept} = w as StoredWorktree & {origin?: unknown};
      const repos = kept.repos.map(r => {
        const {returnBranch: _r, ...repo} = r as typeof r & {
          returnBranch?: unknown;
        };

        return repo;
      });

      return {...kept, repos};
    });

    return {
      ...rest,
      ...(worktrees && {worktrees}),
      sources: migrateLegacySources(legacy) ?? rest.sources,
    };
  });

  // Threads used to be tied to a branch and moved between places after it; now they stay in their place.
  const threads = data.threads.map(t => {
    const {branch: _, ...rest} = t as StoredThreadMeta & {branch?: unknown};

    return rest;
  });

  return {...data, projects, threads, version: WORKSPACE_VERSION};
}

/** A thread as read from the file, with where it works filled in. */
export function threadFromDisk(t: StoredThreadMeta): ThreadMeta {
  return {
    ...t,
    worktreeId: t.worktreeId ?? null,
    placement: t.placement ?? 'local',
  };
}

/** A thread as written to the file: Local and this computer left out. */
export function threadToDisk({
  worktreeId,
  placement,
  ...rest
}: ThreadMeta): StoredThreadMeta {
  return {
    ...rest,
    ...(worktreeId && {worktreeId}),
    ...(placement === 'cloud' && {placement}),
  };
}

export function workspaceFromDisk(data: StoredWorkspace): WorkspaceData {
  return {...data, threads: data.threads.map(threadFromDisk)};
}

export function workspaceToDisk(data: WorkspaceData): StoredWorkspace {
  return {...data, threads: data.threads.map(threadToDisk)};
}
