import {existsSync} from 'node:fs';
import {isAbsolute, relative, resolve} from 'node:path';

/** Finds a path the agent used, absolute, "folder-name/rest" or relative to the first folder, inside a project folder. */
export function locateFile(
  folders: {name: string; path: string}[],
  path: string,
): {root: string; absolute: string} | null {
  const candidates: {root: string; absolute: string}[] = [];

  if (isAbsolute(path)) {
    for (const f of folders)
      candidates.push({root: f.path, absolute: resolve(path)});
  } else {
    const [head, ...rest] = path.split(/[\\/]/);
    for (const f of folders)
      if (f.name === head)
        candidates.push({root: f.path, absolute: resolve(f.path, ...rest)});
    for (const f of folders)
      candidates.push({root: f.path, absolute: resolve(f.path, path)});
  }

  const inside = candidates.filter(({root, absolute}) => {
    const rel = relative(root, absolute);

    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  });

  return inside.find(c => existsSync(c.absolute)) ?? inside[0] ?? null;
}
