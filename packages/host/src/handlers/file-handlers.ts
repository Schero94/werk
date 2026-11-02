import {existsSync} from 'node:fs';
import {readFile, stat} from 'node:fs/promises';
import {extname, relative} from 'node:path';

import type {FileArtifact} from '@rokura/protocol/host-api/artifacts';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';
import {locateFile} from '../locate-file';
import {stagePendingPage} from '../preview';

/** Past these a file isn't shown in a tab: open it in its own app instead. */
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
};

/** Text has no NUL bytes in its first 8 KB; binaries nearly always do. */
const looksBinary = (buf: Buffer): boolean => buf.subarray(0, 8192).includes(0);

/**
 * Files the agent mentions in its replies, opened from the transcript. Paths are looked up in the open project's
 * folders, and anything outside them is refused: the transcript shows agent output, which can't be trusted.
 */
export function fileHandlers(
  ctx: AppContext,
): Pick<Handlers, 'findFile' | 'openFile' | 'readFile'> {
  const {store} = ctx;

  function find(path: string) {
    const projectId = store.activeProjectId;
    if (!projectId || !store.project(projectId)) return null;
    const mounts = store.mounts(projectId, store.activeThreadId);
    const file = locateFile(mounts, path);
    if (!file || !existsSync(file.absolute)) return null;

    return {
      ...file,
      folder: mounts.find(m => m.path === file.root)?.name ?? '',
    };
  }

  return {
    findFile(path) {
      const file = find(path);
      if (!file) return null;

      // No host path: the client may be on another machine. The folder's name and the path inside it say where it is.
      return {
        folder: file.folder,
        relative: relative(file.root, file.absolute).split('\\').join('/'),
      };
    },

    async readFile(path): Promise<FileArtifact> {
      const file = find(path);
      if (!file) throw new Error(`${path} isn't in this project.`);
      const where = {
        folder: file.folder,
        relative: relative(file.root, file.absolute).split('\\').join('/'),
      };

      const info = await stat(file.absolute);
      if (!info.isFile())
        return {...where, type: 'unsupported', reason: "It's a folder."};
      const ext = extname(file.absolute).toLowerCase();
      const image = IMAGE_TYPES[ext];

      if (image) {
        if (info.size > MAX_IMAGE_BYTES)
          return {
            ...where,
            type: 'unsupported',
            reason: 'This image is too big to show here.',
          };
        const body = await readFile(file.absolute);

        return {
          ...where,
          type: 'image',
          url: `data:${image};base64,${body.toString('base64')}`,
        };
      }

      if (info.size > MAX_TEXT_BYTES)
        return {
          ...where,
          type: 'unsupported',
          reason: 'This file is too big to show here.',
        };
      const body = await readFile(file.absolute);
      if (looksBinary(body))
        return {...where, type: 'unsupported', reason: "This file isn't text."};
      const text = body.toString('utf8');

      // Pages are served sandboxed with no network, like an attached HTML file, so the file can't reach the app.
      if (ext === '.html' || ext === '.htm')
        return {...where, type: 'html', url: stagePendingPage(text)};

      return {...where, type: 'text', text};
    },

    async openFile(path, action) {
      const file = find(path);
      if (!file) throw new Error(`${path} isn't in this project.`);
      const shell = requireDesktop(ctx.env);
      if (action === 'reveal') return shell.showItemInFolder(file.absolute);

      if (action === 'default') {
        const error = await shell.openPath(file.absolute);
        if (error) throw new Error(error);

        return;
      }

      await shell.openInBrowser(file.absolute);
    },
  };
}
