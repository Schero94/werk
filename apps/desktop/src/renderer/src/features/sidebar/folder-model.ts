import type {ThreadSummary} from '@n8n-werk/protocol/host-api/types';

/**
 * Folders the user makes to sort their threads, across every project. A folder holds folders and top-level threads; a
 * sub-thread always sits under the thread that started it, so it never has a folder of its own. Folders only sort:
 * where a thread works (its project, worktree, Local or Cloud) stays the thread's own.
 */
export interface ThreadFolder {
  id: string;
  name: string;
  /** The folder it sits in, or null at the top level. */
  parentId: string | null;
}

export interface Folders {
  folders: readonly ThreadFolder[];
  /** Each filed top-level thread's folder, by thread id. A thread not here, or in a folder since deleted, is at the top level. */
  placed: Readonly<Record<string, string>>;
  /** The folders the user folded. */
  closed: readonly string[];
}

export const NO_FOLDERS: Folders = {folders: [], placed: {}, closed: []};

/** What the view state holds, read defensively: another build or device may have written it. */
export function readFolders(value: unknown): Folders {
  if (typeof value !== 'object' || value === null) return NO_FOLDERS;
  const v = value as Partial<Folders>;

  return {
    folders: Array.isArray(v.folders) ? v.folders : [],
    placed: typeof v.placed === 'object' && v.placed !== null ? v.placed : {},
    closed: Array.isArray(v.closed) ? v.closed : [],
  };
}

/** Whether `id` is `ancestor` or sits somewhere inside it. */
function within(
  folders: readonly ThreadFolder[],
  id: string | null,
  ancestor: string,
): boolean {
  let cur = folders.find(f => f.id === id);

  while (cur) {
    if (cur.id === ancestor) return true;
    cur = folders.find(f => f.id === cur?.parentId);
  }

  return false;
}

export const withFolder = (s: Folders, folder: ThreadFolder): Folders => ({
  ...s,
  folders: [...s.folders, folder],
  // Its parent opens, so the new folder is in view.
  closed: s.closed.filter(id => id !== folder.parentId),
});

export const renamedFolder = (
  s: Folders,
  id: string,
  name: string,
): Folders => ({
  ...s,
  folders: s.folders.map(f => (f.id === id ? {...f, name} : f)),
});

/** Deletes a folder. What it held moves up one level: a thread is never deleted with it. */
export function withoutFolder(s: Folders, id: string): Folders {
  const gone = s.folders.find(f => f.id === id);
  if (!gone) return s;
  const up = gone.parentId;
  const placed: Record<string, string> = {};

  for (const [thread, folder] of Object.entries(s.placed)) {
    if (folder !== id) placed[thread] = folder;
    else if (up) placed[thread] = up;
  }

  return {
    folders: s.folders
      .filter(f => f.id !== id)
      .map(f => (f.parentId === id ? {...f, parentId: up} : f)),
    placed,
    closed: s.closed.filter(c => c !== id),
  };
}

/** Moves a folder into another, or to the top level; never into itself or one inside it. */
export function folderMoved(
  s: Folders,
  id: string,
  parentId: string | null,
): Folders {
  if (parentId !== null && within(s.folders, parentId, id)) return s;

  return {
    ...s,
    folders: s.folders.map(f => (f.id === id ? {...f, parentId} : f)),
  };
}

/** Files a thread in a folder, or at the top level when `folderId` is null. */
export function threadFiled(
  s: Folders,
  threadId: string,
  folderId: string | null,
): Folders {
  const {[threadId]: _, ...rest} = s.placed;

  return {...s, placed: folderId ? {...rest, [threadId]: folderId} : rest};
}

export function folderOpened(s: Folders, id: string, open: boolean): Folders {
  if (open) return {...s, closed: s.closed.filter(c => c !== id)};

  return s.closed.includes(id) ? s : {...s, closed: [...s.closed, id]};
}

export interface ThreadTree {
  /** The sub-threads each thread started, by its id, in the order given. */
  kids: ReadonlyMap<string, ThreadSummary[]>;
  /** The top-level threads in each folder, by folder id; null is the top level. */
  roots: ReadonlyMap<string | null, ThreadSummary[]>;
}

/**
 * Sorts threads into the tree: each sub-thread under the thread that started it, each other thread in its folder. A
 * sub-thread whose parent isn't listed (archived, or hidden) stands at the top level, in its own folder if it has one.
 */
export function threadTree(
  threads: readonly ThreadSummary[],
  s: Folders,
): ThreadTree {
  const listed = new Set(threads.map(t => t.id));
  const folderIds = new Set(s.folders.map(f => f.id));
  const kids = new Map<string, ThreadSummary[]>();
  const roots = new Map<string | null, ThreadSummary[]>();

  const push = <K>(map: Map<K, ThreadSummary[]>, key: K, t: ThreadSummary) => {
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  };

  for (const t of threads) {
    if (t.startedBy && listed.has(t.startedBy)) push(kids, t.startedBy, t);
    else {
      const folder = s.placed[t.id];
      push(roots, folder && folderIds.has(folder) ? folder : null, t);
    }
  }

  return {kids, roots};
}

/** Every thread inside a folder, its sub-folders' and sub-threads too, for the dot that says one needs you. */
export function threadsIn(
  tree: ThreadTree,
  folders: readonly ThreadFolder[],
  folderId: string,
): ThreadSummary[] {
  const out: ThreadSummary[] = [];

  const addThread = (t: ThreadSummary) => {
    out.push(t);
    tree.kids.get(t.id)?.forEach(addThread);
  };

  const addFolder = (id: string) => {
    tree.roots.get(id)?.forEach(addThread);
    for (const f of folders) if (f.parentId === id) addFolder(f.id);
  };

  addFolder(folderId);

  return out;
}
