import type {
  DirEntry,
  FileArtifact,
} from '@n8n-loop/protocol/host-api/artifacts';
import type {FactoryFile} from '@n8n-loop/protocol/host-api/factory';
import {useMemo} from 'react';

import {host} from '@/lib/host';

/**
 * A piece of work's folder, `.factory/work/<slug>/`, as the file panel and the file viewer read it. The folder is in the
 * work's own worktree, not the open project, so the usual file calls can't reach it: the listing comes from the work's
 * file list, and a file is read through the host's Factory call.
 */
export function useWorkFiles(
  work: {id: string; slug: string; files: FactoryFile[]} | undefined,
) {
  const id = work?.id;
  const slug = work?.slug;
  // The tree reloads when this changes, so it follows the files, not each refresh of the work.
  const key = work?.files.map(f => f.path).join('\n');

  return useMemo(() => {
    if (!id || !slug) return undefined;
    const paths = key ? key.split('\n') : [];

    return {
      source: {
        title: `work/${slug}`,
        list: (dir: string): Promise<DirEntry[]> => {
          const seen = new Map<string, DirEntry>();
          const prefix = dir ? `${dir}/` : '';

          for (const p of paths) {
            if (!p.startsWith(prefix)) continue;
            const [name, ...rest] = p.slice(prefix.length).split('/');
            if (name && !seen.has(name))
              seen.set(name, {name, dir: rest.length > 0});
          }

          return Promise.resolve(
            [...seen.values()].sort((a, b) =>
              a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1,
            ),
          );
        },
      },
      read: async (path: string): Promise<FileArtifact> => {
        const where = {folder: `.factory/work/${slug}`, relative: path};
        const c = await host.factoryFile(id, path);

        return c.image
          ? {...where, type: 'image', url: c.image}
          : {...where, type: 'text', text: c.text ?? ''};
      },
    };
  }, [id, slug, key]);
}
