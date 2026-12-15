export const requestLinkClass =
  'cursor-pointer rounded-sm type-caption text-muted-ink underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring';

/** Files grouped by folder, folders in the order they first appear. */
export function byFolder(paths: string[]): [string, string[]][] {
  const groups = new Map<string, string[]>();

  for (const path of paths) {
    const slash = path.lastIndexOf('/');
    const dir = path.slice(0, slash + 1) || './';
    const names = groups.get(dir) ?? [];
    names.push(path.slice(slash + 1));
    groups.set(dir, names);
  }

  return [...groups];
}
