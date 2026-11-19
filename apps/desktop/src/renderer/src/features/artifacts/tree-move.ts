const parentOf = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

/**
 * Whether dragging `source` onto folder `target` in the project tree could move it there: not onto itself, into its
 * own child, or back into the folder it's already in.
 */
export function canDropOn(source: string, target: string): boolean {
  if (!source || source === target) return false;
  if (target.startsWith(`${source}/`)) return false;

  return target !== parentOf(source);
}
