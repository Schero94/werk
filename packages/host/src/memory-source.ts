import {existsSync, readFileSync, realpathSync, statSync} from 'node:fs';
import {isAbsolute, join, relative, resolve} from 'node:path';

import {type MemoryScope, memoryScopeKey} from '@n8n-loop/protocol';

import {projectMemoryScopes} from './long-term-memory';
import {sandboxMounts} from './sources';
import type {WorkspaceStore} from './stores/workspace-store';

const MAX_BYTES = 200_000;

/**
 * The current text of the file a memory entry was read from (`file:<path>`), looked up in the folders of the projects
 * that share the entry's scope. Only ever inside those folders; undefined when it's not there, too big or the scope
 * has no folders (the user's own, a system's).
 */
export function readMemorySource(
  store: WorkspaceStore,
  scope: MemoryScope,
  from: string,
): string | undefined {
  if (
    !from.startsWith('file:') ||
    scope.kind === 'user' ||
    scope.kind === 'system'
  )
    return undefined;
  const path = from.slice(5).trim();
  const key = memoryScopeKey(scope);

  for (const project of store.projects) {
    const s = projectMemoryScopes(store, project.id);
    if (![s.project, ...s.alsoRead].some(x => memoryScopeKey(x) === key))
      continue;

    for (const mount of sandboxMounts(project.sources)) {
      const file = isAbsolute(path)
        ? resolve(path)
        : resolve(join(mount.path, path));

      if (!existsSync(file)) continue;

      try {
        const real = realpathSync(file);
        const rel = relative(realpathSync(mount.path), real);
        if (rel.startsWith('..') || isAbsolute(rel)) continue;
        if (statSync(real).size > MAX_BYTES) return undefined;

        return readFileSync(real, 'utf8');
      } catch {
        // Unreadable: try the next folder.
      }
    }
  }

  return undefined;
}
