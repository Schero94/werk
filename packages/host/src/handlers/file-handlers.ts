import {spawn} from 'node:child_process';
import {existsSync, statSync} from 'node:fs';
import {mkdir, readdir, readFile, stat, writeFile} from 'node:fs/promises';
import {dirname, extname, join, normalize, posix, relative} from 'node:path';

import type {
  CodeMatch,
  DirEntry,
  FileArtifact,
} from '@n8n-loop/protocol/host-api/artifacts';
import {fileView, previewKey} from '@n8n-loop/protocol/host-api/preview';

import type {AppContext} from '../app-context';
import {isInside} from '../canvas/preview-files';
import {standalonePage} from '../canvas/save-page';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';
import {locateFile} from '../locate-file';
import {safeFileName} from '../threads/attachments';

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

const MAX_MATCHES = 200;

/** Plain-text, smart-case ripgrep over a folder, stopped after MAX_MATCHES lines. Paths come back relative to cwd. */
function ripgrep(cwd: string, query: string): Promise<CodeMatch[]> {
  return new Promise((resolve, reject) => {
    const rg = spawn(
      'rg',
      [
        '--line-number',
        '--no-heading',
        '--with-filename',
        '--color=never',
        '--fixed-strings',
        '--smart-case',
        '--max-columns=300',
        '--max-count=20',
        '--hidden',
        '-g',
        '!.git',
        '--',
        query,
        '.',
      ],
      {cwd, stdio: ['ignore', 'pipe', 'pipe']},
    );

    const matches: CodeMatch[] = [];
    let rest = '';
    let stderr = '';

    rg.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (matches.length >= MAX_MATCHES) return;
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';

      for (const l of lines) {
        const m = /^(.*?):(\d+):(.*)$/.exec(l);
        if (!m) continue;
        matches.push({
          path: m[1]!.replace(/^\.\//, ''),
          line: Number(m[2]),
          text: m[3]!.trim(),
        });

        if (matches.length >= MAX_MATCHES) {
          rg.kill();
          break;
        }
      }
    });

    rg.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
    rg.on('error', err =>
      reject(
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? new Error('Code search needs ripgrep (rg) installed.')
          : err,
      ),
    );

    // 0: matches, 1: none, a signal: we had enough and stopped it.
    rg.on('close', (code, signal) =>
      code === 0 || code === 1 || signal
        ? resolve(matches)
        : reject(new Error(stderr.trim() || `ripgrep exited with ${code}`)),
    );
  });
}

const MAX_FILES_LISTED = 200_000;
const MAX_FILE_MATCHES = 100;

/**
 * Every file in a folder, as ripgrep sees them (honouring .gitignore, hidden files in, .git out), plus
 * gitignored .env* files (.env.local and friends), which people look for but never live in git.
 * Paths relative to cwd.
 */
async function listFiles(cwd: string): Promise<string[]> {
  const files = await rgFiles(cwd, ['!.git']);
  const seen = new Set(files);
  const env = await rgFiles(cwd, [
    '--no-ignore',
    '.env*',
    '!**/.git',
    '!**/node_modules',
    '!**/dist',
    '!**/build',
    '!**/.turbo',
  ]).catch(() => []);

  for (const f of env) if (!seen.has(f)) files.push(f);

  return files;
}

/** Runs `rg --files`; entries in `globs` are -g globs, except '--no-ignore'. */
function rgFiles(cwd: string, globs: string[]): Promise<string[]> {
  const args = ['--files', '--hidden', '--color=never'];

  for (const g of globs)
    if (g === '--no-ignore') args.push(g);
    else args.push('-g', g);

  return new Promise((resolve, reject) => {
    const rg = spawn('rg', [...args, '.'], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const files: string[] = [];
    let rest = '';
    let stderr = '';

    rg.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (files.length >= MAX_FILES_LISTED) return;
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';

      for (const l of lines) {
        if (l)
          files.push(
            l
              .replace(/^\.[\\/]/, '')
              .split('\\')
              .join('/'),
          );

        if (files.length >= MAX_FILES_LISTED) {
          rg.kill();
          break;
        }
      }
    });

    rg.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
    rg.on('error', err =>
      reject(
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? new Error('File search needs ripgrep (rg) installed.')
          : err,
      ),
    );

    // 0: files, 1: none, 2: some unreadable (still a list), a signal: we had enough.
    rg.on('close', (code, signal) =>
      code === 0 || code === 1 || code === 2 || signal
        ? resolve(files)
        : reject(new Error(stderr.trim() || `ripgrep exited with ${code}`)),
    );
  });
}

/** Subsequence match, scored so prefix and word-start hits rank first; -1 for no match. */
function fuzzy(q: string, t: string): number {
  const at = t.indexOf(q);
  if (at === 0) return 1000;
  if (at > 0) return (/[\s/._-]/.test(t[at - 1]!) ? 800 : 500) - at;
  let i = 0;
  let s = 0;

  for (let j = 0; j < t.length && i < q.length; j++)
    if (t[j] === q[i]) {
      s += j === 0 || /[\s/._-]/.test(t[j - 1]!) ? 10 : 1;
      i++;
    }

  return i === q.length ? s : -1;
}

/** How well a path matches a file-name search: hits in the file's own name beat hits in its folders. */
function pathScore(query: string, path: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '');
  const p = path.toLowerCase();
  const name = p.slice(p.lastIndexOf('/') + 1);
  const inName = fuzzy(q, name);
  if (inName >= 0) return 10_000 + inName - name.length;
  const inPath = fuzzy(q, p);

  return inPath < 0 ? -1 : inPath - p.length / 100;
}

/**
 * Files the agent mentions in its replies, opened from the transcript. Paths are looked up in the open project's
 * folders, and anything outside them is refused: the transcript shows agent output, which can't be trusted.
 */
export function fileHandlers(
  ctx: Pick<AppContext, 'store' | 'cloud' | 'env' | 'previewStage'> &
    Partial<Pick<AppContext, 'userEdits'>>,
): Pick<
  Handlers,
  | 'findFile'
  | 'filePath'
  | 'openFile'
  | 'pagePath'
  | 'openPage'
  | 'savePage'
  | 'readFile'
  | 'saveFile'
  | 'listDir'
  | 'searchCode'
  | 'searchFiles'
> {
  const {store} = ctx;

  /** A folder of the open local project, given as "folder-name/rest" ("" for none): its absolute path. */
  function folderPath(path: string) {
    const projectId = store.activeProjectId;
    if (!projectId || !store.project(projectId)) return undefined;
    if (store.placement(store.activeThreadId) === 'cloud')
      throw new Error("Browsing files in a cloud thread isn't supported yet.");
    const mounts = store.mounts(projectId, store.activeThreadId);
    // A folder's own name is its root, which locateFile doesn't return: it only finds paths inside a folder.
    const root = mounts.find(m => m.name === path)?.path;
    const abs = root ?? locateFile(mounts, path)?.absolute;
    if (!abs) throw new Error(`${path} isn't in this project.`);

    return abs;
  }

  /** The folders a search covers: one given as for listDir, or (for "") every folder of the open project. */
  function searchDirs(path: string) {
    const projectId = store.activeProjectId;

    return path
      ? [{name: path, abs: folderPath(path)}]
      : projectId && store.project(projectId)
        ? store
            .mounts(projectId, store.activeThreadId)
            .map(m => ({name: m.name, abs: m.path}))
        : [];
  }

  /** The file in the open local project, or null; one that isn't there yet only with `missingToo`, for creating it. */
  function find(path: string, missingToo = false) {
    const projectId = store.activeProjectId;
    if (!projectId || !store.project(projectId)) return null;
    const mounts = store.mounts(projectId, store.activeThreadId);
    const file = locateFile(mounts, path);
    if (!file || (!missingToo && !existsSync(file.absolute))) return null;

    return {
      ...file,
      folder: mounts.find(m => m.path === file.root)?.name ?? '',
    };
  }

  /** One of the open local project's folders, given by its path or name: its absolute path, or undefined. */
  function projectFolder(path: string) {
    const projectId = store.activeProjectId;
    if (!projectId || !store.project(projectId)) return undefined;

    return store
      .mounts(projectId, store.activeThreadId)
      .find(m => m.path === path || m.name === path)?.path;
  }

  /** A saved `show_page` HTML file on disk, or null when the thread or page isn't there. */
  function savedPage(
    threadId: string,
    callId: string,
    page: string,
  ): string | null {
    if (!store.thread(threadId)) return null;
    const root = join(
      store.attachmentsDir(threadId),
      'previews',
      previewKey(callId),
    );

    const file = join(root, normalize(page));
    if (!isInside(root, file) || !/\.html?$/i.test(file)) return null;

    return statSync(file, {throwIfNoEntry: false})?.isFile() ? file : null;
  }

  /** Nearest existing entry at or above `abs`, stopping at `floor` so revealing an unsaved file opens its folder. */
  function existingAtOrAbove(abs: string, floor: string): string {
    let cur = abs;

    while (!existsSync(cur) && cur !== floor) {
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }

    return cur;
  }

  /**
   * The file in the open cloud thread's box, or null; undefined when the open thread isn't a cloud one. A file that
   * isn't there yet is found only with `missingToo`, for creating it; its `info` is then undefined.
   */
  async function findInCloud(path: string, missingToo = false) {
    const projectId = store.activeProjectId;
    const threadId = store.activeThreadId;
    if (!projectId || store.placement(threadId) !== 'cloud') return undefined;
    const box = ctx.cloud.sandbox(projectId, threadId);

    let abs: string;

    try {
      abs = posix.isAbsolute(path) ? path : box.resolve(path);
    } catch {
      return null;
    }

    const mount = box.mounts.find(
      m => abs === m.path || abs.startsWith(`${m.path}/`),
    );

    if (!mount || !threadId || store.thread(threadId)?.placement !== 'cloud')
      return null;
    const info = await box.stat(abs).catch(() => undefined);
    if (!info && !missingToo) return null;

    return {
      box,
      abs,
      info,
      where: {folder: mount.name, relative: posix.relative(mount.path, abs)},
    };
  }

  return {
    async findFile(path) {
      const cloud = await findInCloud(path);
      if (cloud !== undefined) return cloud?.where ?? null;
      const file = find(path);
      if (!file) return null;

      // No host path: the client may be on another machine. The folder's name and the path inside it say where it is.
      return {
        folder: file.folder,
        relative: relative(file.root, file.absolute).split('\\').join('/'),
        // A folder is shown in the file tree rather than opened in a tab.
        ...(statSync(file.absolute, {throwIfNoEntry: false})?.isDirectory() && {
          dir: true,
        }),
      };
    },

    async readFile(path): Promise<FileArtifact> {
      const cloud = await findInCloud(path);

      if (cloud === null) throw new Error(`${path} isn't in this thread.`);

      if (cloud) {
        const {where, info, box, abs} = cloud;
        if (IMAGE_TYPES[extname(abs).toLowerCase()])
          return {
            ...where,
            type: 'unsupported',
            reason: "Images in a cloud sandbox can't be shown yet.",
          };
        const kind = fileView(abs)?.kind;
        if (kind === 'pdf' || kind === 'video' || kind === 'audio')
          return {
            ...where,
            type: 'unsupported',
            reason: `${kind === 'pdf' ? 'PDFs' : 'Video and audio files'} in a cloud sandbox can't be shown yet.`,
          };
        if (info!.size > MAX_TEXT_BYTES)
          return {
            ...where,
            type: 'unsupported',
            reason: 'This file is too big to show here.',
          };
        const text = await box.readAbsolute(abs).catch(() => null);
        if (text === null)
          return {
            ...where,
            type: 'unsupported',
            reason: "It's a folder.",
            dir: true,
          };
        if (text.slice(0, 8192).includes('\0'))
          return {
            ...where,
            type: 'unsupported',
            reason: "This file isn't text.",
          };

        return {...where, type: 'text', text};
      }

      const file = find(path);
      if (!file) throw new Error(`${path} isn't in this project.`);
      const where = {
        folder: file.folder,
        relative: relative(file.root, file.absolute).split('\\').join('/'),
      };

      const info = await stat(file.absolute);
      if (!info.isFile())
        return {
          ...where,
          type: 'unsupported',
          reason: "It's a folder.",
          dir: true,
        };
      const ext = extname(file.absolute).toLowerCase();
      const image = IMAGE_TYPES[ext];

      // PDFs, video and audio are served from disk for Chromium to show, however big.
      const view = fileView(file.absolute);

      if (
        view?.kind === 'pdf' ||
        view?.kind === 'video' ||
        view?.kind === 'audio'
      ) {
        const url = ctx.previewStage.localFile(file.absolute);
        if (url) return {...where, type: view.kind, url};
      }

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
        return {...where, type: 'html', url: ctx.previewStage.page(text)};

      return {...where, type: 'text', text};
    },

    async saveFile(path, text, expected) {
      const threadId = store.activeThreadId;
      // null: a file the user is creating, written only if nothing is there yet.
      const creating = expected === null;
      const cloud = await findInCloud(path, creating);
      if (cloud === null) throw new Error(`${path} isn't in this thread.`);
      let where: {folder: string; relative: string};
      let folders: number;

      if (cloud) {
        // The box can't write only-if-missing, so creating checks first; the gap is a moment, not an edit session.
        if (!creating || cloud.info) {
          const now = await cloud.box.readAbsolute(cloud.abs);
          if (now !== expected) return {saved: false, text: now};
        }

        await cloud.box.writeFile(cloud.abs, text);
        where = cloud.where;
        folders = cloud.box.mounts.length;
      } else {
        const file = find(path, creating);
        if (!file) throw new Error(`${path} isn't in this project.`);

        if (creating) {
          await mkdir(dirname(file.absolute), {recursive: true});

          try {
            await writeFile(file.absolute, text, {
              encoding: 'utf8',
              flag: 'wx',
            });
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
            if ((await stat(file.absolute)).isDirectory())
              throw new Error(`${path} is a folder.`);

            // Made by someone else (the agent, most likely) since it was named: the user picks which to keep.
            return {saved: false, text: await readFile(file.absolute, 'utf8')};
          }
        } else {
          const now = await readFile(file.absolute, 'utf8');
          if (now !== expected) return {saved: false, text: now};
          await writeFile(file.absolute, text, 'utf8');
        }

        where = {
          folder: file.folder,
          relative: relative(file.root, file.absolute).split('\\').join('/'),
        };

        folders = store.mounts(store.activeProjectId!, threadId).length;
      }

      // Named as the agent names it: inside a folder, unless the workspace has several.
      if (threadId)
        ctx.userEdits?.add(
          threadId,
          folders > 1 ? `${where.folder}/${where.relative}` : where.relative,
          creating,
        );

      return {saved: true};
    },

    async listDir(path): Promise<DirEntry[]> {
      const projectId = store.activeProjectId;
      if (!projectId || !store.project(projectId)) return [];
      if (store.placement(store.activeThreadId) === 'cloud')
        throw new Error(
          "Browsing files in a cloud thread isn't supported yet.",
        );
      const mounts = store.mounts(projectId, store.activeThreadId);
      if (!path) return mounts.map(m => ({name: m.name, dir: true}));

      // A folder's own name is its root, which locateFile doesn't return: it only finds paths inside a folder.
      const root = mounts.find(m => m.name === path)?.path;
      const abs = root ?? locateFile(mounts, path)?.absolute;
      if (!abs) throw new Error(`${path} isn't in this project.`);

      const entries = await readdir(abs, {withFileTypes: true});
      const list = await Promise.all(
        entries
          .filter(e => e.name !== '.git' && e.name !== '.DS_Store')
          .map(async e => ({
            name: e.name,
            // A link to a folder browses like one.
            dir:
              e.isDirectory() ||
              (e.isSymbolicLink() &&
                (await stat(join(abs, e.name)).then(
                  s => s.isDirectory(),
                  () => false,
                ))),
          })),
      );

      return list.sort((a, b) =>
        a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1,
      );
    },

    async searchCode(path, query): Promise<CodeMatch[]> {
      const out: CodeMatch[] = [];

      for (const {name, abs} of searchDirs(path)) {
        if (!abs || out.length >= MAX_MATCHES) continue;
        for (const m of await ripgrep(abs, query))
          out.push({...m, path: `${name}/${m.path.split('\\').join('/')}`});
      }

      return out.slice(0, MAX_MATCHES);
    },

    async searchFiles(path, query): Promise<string[]> {
      const scored: {path: string; s: number}[] = [];

      for (const {name, abs} of searchDirs(path)) {
        if (!abs) continue;

        for (const f of await listFiles(abs)) {
          const s = pathScore(query, f);
          if (s >= 0) scored.push({path: `${name}/${f}`, s});
        }
      }

      return scored
        .sort((a, b) => b.s - a.s)
        .slice(0, MAX_FILE_MATCHES)
        .map(x => x.path);
    },

    filePath(path) {
      return projectFolder(path) ?? find(path, true)?.absolute ?? null;
    },

    async openFile(path, action) {
      // One of the project's own folders, by path or name, which find() doesn't return: it only finds what's inside.
      const root = action === 'reveal' ? projectFolder(path) : undefined;
      if (root) return requireDesktop(ctx.env).showItemInFolder(root);

      const file = find(path, action === 'reveal');
      if (!file) throw new Error(`${path} isn't in this project.`);
      const shell = requireDesktop(ctx.env);

      if (action === 'reveal') {
        shell.showItemInFolder(existingAtOrAbove(file.absolute, file.root));

        return;
      }

      if (action === 'default') {
        const error = await shell.openPath(file.absolute);
        if (error) throw new Error(error);

        return;
      }

      await shell.openInBrowser(file.absolute);
    },

    pagePath(threadId, callId, page) {
      return savedPage(threadId, callId, page);
    },

    async openPage(threadId, callId, page, action) {
      const file = savedPage(threadId, callId, page);
      if (!file) throw new Error("This page isn't saved on disk.");
      const shell = requireDesktop(ctx.env);
      if (action === 'reveal') return shell.showItemInFolder(file);

      await shell.openInBrowser(file);
    },

    async savePage(threadId, callId, page, title) {
      const file = savedPage(threadId, callId, page);
      if (!file) throw new Error("This page isn't saved on disk.");
      const shell = requireDesktop(ctx.env);
      if (!shell.pickSaveFile)
        throw new Error('Saving files needs the desktop app.');
      // Built before asking where, so a page that can't be read fails before the dialog.
      const html = await standalonePage(
        join(store.attachmentsDir(threadId), 'previews', previewKey(callId)),
        page,
      );

      const name = safeFileName(title.replaceAll(/[/\\]/g, ' ')) || 'page';
      const path = await shell.pickSaveFile(
        join(ctx.env.homeDir, 'Downloads', `${name}.html`),
        {name: 'Web page', extensions: ['html']},
        'Save page',
      );

      if (!path) return null;
      await writeFile(path, html);

      return path;
    },
  };
}
