import {isAbsolute, join, relative, sep} from 'node:path';

/**
 * Paths inside the host's data folder (the worktrees Rokura keeps) are saved relative to it, as `$data/…`, so
 * workspace.json doesn't name one machine's folders: another host, or the same data folder moved, resolves them against
 * its own. Paths elsewhere (the user's project folders) are this host's bindings and stay as they are.
 */
const DATA = '$data';

export function toPortable(path: string, dataDir: string): string {
  const rel = relative(dataDir, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return path;

  return `${DATA}/${rel.split(sep).join('/')}`;
}

export function fromPortable(path: string, dataDir: string): string {
  if (!path.startsWith(`${DATA}/`)) return path;

  return join(dataDir, ...path.slice(DATA.length + 1).split('/'));
}

interface WithWorktrees {
  projects?: {worktrees?: {repos: {path: string}[]}[]}[];
}

/** The workspace with each worktree folder's path mapped by `fn`; everything else is shared, not copied. */
export function mapWorktreePaths<T extends WithWorktrees>(
  data: T,
  fn: (path: string) => string,
): T {
  if (!data.projects) return data;

  return {
    ...data,
    projects: data.projects.map(p =>
      p.worktrees
        ? {
            ...p,
            worktrees: p.worktrees.map(w => ({
              ...w,
              repos: w.repos.map(r => ({...r, path: fn(r.path)})),
            })),
          }
        : p,
    ),
  };
}
