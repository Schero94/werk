import {spawn} from 'node:child_process';
import {existsSync, realpathSync, statSync} from 'node:fs';
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  posix,
  relative,
  sep,
} from 'node:path';

import type {
  CodeMatch,
  DirEntry,
  FileArtifact,
} from '@n8n-loop/protocol/host-api/artifacts';
import type {
  ListDirOptions,
  SearchOptions,
} from '@n8n-loop/protocol/host-api/inputs';
import {fileView, previewKey} from '@n8n-loop/protocol/host-api/preview';

import type {AppContext} from '../app-context';
import {previewHasFile} from '../canvas/preview-cas';
import {isInside} from '../canvas/preview-files';
import {standalonePage} from '../canvas/save-page';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';
import {locateFile} from '../locate-file';
import {ripgrepArgs} from '../search-args';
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

/** ripgrep over a folder (see ripgrepArgs), stopped after MAX_MATCHES lines. Paths come back relative to cwd. */
function ripgrep(
  cwd: string,
  query: string,
  options?: SearchOptions,
): Promise<CodeMatch[]> {
  return new Promise((resolve, reject) => {
    const rg = spawn('rg', ripgrepArgs(query, options), {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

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

/**
 * Which of `names` (direct children of `dir`) git ignores, via `git check-ignore`. Empty when `dir` isn't in a git
 * repo, or git can't be run: nothing is hidden then.
 */
function gitIgnored(dir: string, names: string[]): Promise<Set<string>> {
  if (names.length === 0) return Promise.resolve(new Set());

  return new Promise(resolve => {
    let done = false;

    const finish = (ignored: Set<string>) => {
      if (!done) {
        done = true;
        resolve(ignored);
      }
    };

    const git = spawn('git', ['check-ignore', '--stdin'], {
      cwd: dir,
      stdio: ['pipe', 'pipe', 'ignore'],
    });

    let out = '';
    git.stdout.setEncoding('utf8').on('data', (c: string) => (out += c));
    git.on('error', () => finish(new Set()));
    git.on('close', () => finish(new Set(out.split('\n').filter(Boolean))));
    git.stdin.write(`${names.join('\n')}\n`);
    git.stdin.end();
  });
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

/** Whether two paths are the same file on disk, as one file under two spellings of its name is. */
function sameFile(a: string, b: string) {
  const [x, y] = [statSync(a), statSync(b)];

  return x.dev === y.dev && x.ino === y.ino;
}

/**
 * Files the agent mentions in its replies, opened from the transcript. Paths are looked up in the open project's
 * folders, and anything outside them is refused: the transcript shows agent output, which can't be trusted.
 */
/** The path with links resolved as far as it exists; a new file's folders may not exist yet. */
function realPath(p: string): string {
  if (existsSync(p)) return realpathSync(p);
  const parent = dirname(p);

  return parent === p ? p : join(realPath(parent), basename(p));
}

export function fileHandlers(
  ctx: Pick<
    AppContext,
    'store' | 'cloud' | 'env' | 'fileWatch' | 'previewStage'
  > &
    Partial<Pick<AppContext, 'userEdits' | 'bots'>>,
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
  | 'watchFiles'
  | 'unwatchFiles'
  | 'searchFiles'
  | 'createEntry'
  | 'renamePath'
  | 'duplicatePath'
  | 'deletePath'
> {
  const {store} = ctx;

  const isCloud = (threadId: string | null) =>
    Boolean(ctx.env.cloudOnly) || store.placement(threadId) === 'cloud';

  /** A folder of the open local project, given as "folder-name/rest" ("" for none): its absolute path. */
  function folderPath(path: string) {
    const projectId = store.activeProjectId;
    if (!projectId || !store.project(projectId)) return undefined;
    if (isCloud(store.activeThreadId))
      throw new Error("Browsing files in a cloud thread isn't supported yet.");
    const mounts = store.mounts(projectId, store.activeThreadId);
    // A folder's own name is its root, which locateFile doesn't return: it only finds paths inside a folder.
    const root = mounts.find(m => m.name === path)?.path;
    const abs = root ?? locateFile(mounts, path)?.absolute;
    if (!abs) throw new Error(`${path} isn't in this project.`);

    return abs;
  }

  /**
   * Refuses a change whose folder, once links are followed, is outside the open project's folders: a link inside the
   * project to a folder elsewhere would otherwise let the file tree create, move or delete files there.
   */
  function assertInProject(abs: string, path: string) {
    const projectId = store.activeProjectId;
    const mounts = projectId
      ? store.mounts(projectId, store.activeThreadId)
      : [];

    const real = realPath(dirname(abs));

    const inside = mounts.some(m => {
      const rel = relative(realPath(m.path), real);

      return (
        rel === '' ||
        (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
      );
    });

    if (!inside) throw new Error(`${path} isn't in this project.`);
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
    if (isCloud(store.activeThreadId)) return null;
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

    return previewHasFile(root, page) ? file : null;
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
   * The file in the open cloud place's box, or null; undefined when the open place isn't a cloud one. A file that
   * isn't there yet is found only with `missingToo`, for creating it; its `info` is then undefined.
   */
  async function findInCloud(path: string, missingToo = false) {
    const projectId = store.activeProjectId;
    const threadId = store.activeThreadId;
    if (
      !projectId ||
      (!ctx.env.cloudOnly && store.placement(threadId) !== 'cloud')
    )
      return undefined;
    if (ctx.bots?.ofProject(projectId)) return undefined;
    const box = ctx.cloud.sandbox(projectId, threadId);

    const resolveMount = (p: string): string | null => {
      if (posix.isAbsolute(p)) return posix.normalize(p);
      const norm = posix.normalize(p).replace(/^\/+/, '');
      const cut = norm.indexOf('/');
      const head = cut === -1 ? norm : norm.slice(0, cut);
      const rest = cut === -1 ? '' : norm.slice(cut + 1);
      const byName = box.mounts.find(m => m.name === head);
      if (byName) return rest ? posix.resolve(byName.path, rest) : byName.path;

      try {
        return box.resolve(p);
      } catch {
        return null;
      }
    };

    const abs = resolveMount(path);
    if (!abs) return null;

    const mount = box.mounts.find(
      m => abs === m.path || abs.startsWith(`${m.path}/`),
    );

    if (!mount) return null;
    const info = await box.stat(abs).catch(() => undefined);
    if (!info && !missingToo) return null;

    return {
      box,
      abs,
      info,
      where: {folder: mount.name, relative: posix.relative(mount.path, abs)},
    };
  }

  /** The active cloud box, or undefined when the active place is local or absent. */
  function cloudBox() {
    const projectId = store.activeProjectId;
    const threadId = store.activeThreadId;
    if (!projectId || !store.project(projectId)) return undefined;
    if (ctx.bots?.ofProject(projectId)) return undefined;
    if (!ctx.env.cloudOnly && store.placement(threadId) !== 'cloud')
      return undefined;

    return ctx.cloud.sandbox(projectId, threadId);
  }

  /** A folder of the active cloud box, given as "folder-name" or "folder-name/rest". */
  function cloudFolder(
    box: ReturnType<AppContext['cloud']['sandbox']>,
    path: string,
  ) {
    const norm = posix.normalize(path).replace(/^\/+|\/+$/g, '');
    const cut = norm.indexOf('/');
    const head = cut === -1 ? norm : norm.slice(0, cut);
    const rest = cut === -1 ? '' : norm.slice(cut + 1);
    const mount = box.mounts.find(m => m.name === head);
    if (!mount) throw new Error(`${path} isn't in this project.`);
    const abs = rest ? posix.resolve(mount.path, rest) : mount.path;
    if (abs !== mount.path && !abs.startsWith(`${mount.path}/`))
      throw new Error(`${path} isn't in this project.`);

    return abs;
  }

  /** Runs a plain-text search inside a cloud box folder (ripgrep when installed, else grep). */
  async function searchCloudCode(
    box: ReturnType<AppContext['cloud']['sandbox']>,
    cwd: string,
    query: string,
  ): Promise<CodeMatch[]> {
    const sq = `'${query.replaceAll("'", "'\\''")}'`;
    const cmd =
      `if command -v rg >/dev/null 2>&1; then ` +
      `rg --line-number --no-heading --with-filename --color=never --fixed-strings --smart-case --max-columns=300 --max-count=20 --hidden -g '!.git' -- ${sq} . | head -n ${MAX_MATCHES}; ` +
      `else grep -rnI -F --exclude-dir=.git --exclude-dir=node_modules -- ${sq} . | head -n ${MAX_MATCHES}; fi`;

    const res = await box.exec(cmd, {cwd, timeoutMs: 15_000});
    const matches: CodeMatch[] = [];

    for (const line of res.output.split('\n')) {
      if (matches.length >= MAX_MATCHES) break;
      const m = /^(.*?):(\d+):(.*)$/.exec(line);
      if (!m) continue;
      matches.push({
        path: m[1]!.replace(/^\.\//, ''),
        line: Number(m[2]),
        text: m[3]!.trim(),
      });
    }

    return matches;
  }

  /** Lists project files inside a cloud box folder (ripgrep when installed, else git ls-files / find). */
  async function listCloudFiles(
    box: ReturnType<AppContext['cloud']['sandbox']>,
    cwd: string,
  ): Promise<string[]> {
    const cmd =
      `if command -v rg >/dev/null 2>&1; then ` +
      `rg --files --hidden --color=never -g '!.git' . ; ` +
      `elif git rev-parse --is-inside-work-tree >/dev/null 2>&1; then ` +
      `git ls-files -co --exclude-standard ; ` +
      `else find . -maxdepth 8 -not -path '*/.git/*' -not -path '*/node_modules/*' -type f ; fi | head -n ${MAX_FILES_LISTED}`;

    const res = await box.exec(cmd, {cwd, timeoutMs: 15_000});

    return res.output
      .split('\n')
      .map(l => l.trim().replace(/^\.\//, ''))
      .filter(Boolean);
  }

  return {
    async findFile(path) {
      const cloud = await findInCloud(path);

      if (cloud !== undefined) {
        if (!cloud) return null;
        const isDir = await cloud.box
          .readDir(cloud.abs)
          .then(() => true)
          .catch(() => false);

        return {...cloud.where, ...(isDir && {dir: true})};
      }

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
        const ext = extname(abs).toLowerCase();
        const image = IMAGE_TYPES[ext];
        const view = fileView(abs);

        if (
          view?.kind === 'pdf' ||
          view?.kind === 'video' ||
          view?.kind === 'audio'
        ) {
          if ((info?.size ?? 0) > MAX_IMAGE_BYTES)
            return {
              ...where,
              type: 'unsupported',
              reason: 'This file is too big to show here.',
            };
          const bytes = await box.readAbsoluteBytes(abs);
          const url = ctx.previewStage.file(abs, bytes);
          if (url) return {...where, type: view.kind, url};
        }

        if (image) {
          if ((info?.size ?? 0) > MAX_IMAGE_BYTES)
            return {
              ...where,
              type: 'unsupported',
              reason: 'This image is too big to show here.',
            };
          const bytes = await box.readAbsoluteBytes(abs);

          return {
            ...where,
            type: 'image',
            url: `data:${image};base64,${Buffer.from(bytes).toString('base64')}`,
          };
        }

        if ((info?.size ?? 0) > MAX_TEXT_BYTES)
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
        if (ext === '.html' || ext === '.htm')
          return {...where, type: 'html', url: ctx.previewStage.page(text)};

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

    async listDir(path, options?: ListDirOptions): Promise<DirEntry[]> {
      const projectId = store.activeProjectId;
      if (!projectId || !store.project(projectId)) return [];
      const cloud = cloudBox();

      if (cloud) {
        if (!path) return cloud.mounts.map(m => ({name: m.name, dir: true}));
        const abs = cloudFolder(cloud, path);
        const entries = await cloud.readDir(abs);

        return entries
          .filter(e => e.name !== '.git' && e.name !== '.DS_Store')
          .map(e => ({name: e.name, dir: e.dir}))
          .sort((a, b) =>
            a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1,
          );
      }

      const mounts = store.mounts(projectId, store.activeThreadId);
      if (!path) return mounts.map(m => ({name: m.name, dir: true}));

      // A folder's own name is its root, which locateFile doesn't return: it only finds paths inside a folder.
      const root = mounts.find(m => m.name === path)?.path;
      const abs = root ?? locateFile(mounts, path)?.absolute;
      if (!abs) throw new Error(`${path} isn't in this project.`);

      const entries = await readdir(abs, {withFileTypes: true});
      let kept = entries.filter(
        e => e.name !== '.git' && e.name !== '.DS_Store',
      );

      if (options?.dotfiles === false)
        kept = kept.filter(e => !e.name.startsWith('.'));

      const ignored =
        options?.ignored === false
          ? await gitIgnored(
              abs,
              kept.map(e => e.name),
            )
          : new Set<string>();

      const list = await Promise.all(
        kept
          .filter(e => !ignored.has(e.name))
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

    async searchCode(path, query, options): Promise<CodeMatch[]> {
      const out: CodeMatch[] = [];
      const cloud = cloudBox();

      if (cloud) {
        const dirs = path
          ? [{name: path, abs: cloudFolder(cloud, path)}]
          : cloud.mounts.map(m => ({name: m.name, abs: m.path}));

        for (const {name, abs} of dirs) {
          if (out.length >= MAX_MATCHES) break;
          for (const m of await searchCloudCode(cloud, abs, query))
            out.push({...m, path: `${name}/${m.path}`});
        }

        return out.slice(0, MAX_MATCHES);
      }

      for (const {name, abs} of searchDirs(path)) {
        if (!abs || out.length >= MAX_MATCHES) continue;
        for (const m of await ripgrep(abs, query, options))
          out.push({...m, path: `${name}/${m.path.split('\\').join('/')}`});
      }

      return out.slice(0, MAX_MATCHES);
    },

    async watchFiles(path) {
      // Same resolution as listDir: the open local project's folders, or just the one `path` names.
      if (isCloud(store.activeThreadId))
        throw new Error(
          "Browsing files in a cloud thread isn't supported yet.",
        );
      const roots = searchDirs(path).flatMap(({name, abs}) =>
        abs ? [{name, abs}] : [],
      );

      ctx.fileWatch.start(roots);
    },

    unwatchFiles() {
      ctx.fileWatch.stop();
    },

    async searchFiles(path, query): Promise<string[]> {
      const scored: {path: string; s: number}[] = [];
      const cloud = cloudBox();

      if (cloud) {
        const dirs = path
          ? [{name: path, abs: cloudFolder(cloud, path)}]
          : cloud.mounts.map(m => ({name: m.name, abs: m.path}));

        for (const {name, abs} of dirs) {
          for (const f of await listCloudFiles(cloud, abs)) {
            const s = pathScore(query, f);
            if (s >= 0) scored.push({path: `${name}/${f}`, s});
          }
        }

        return scored
          .sort((a, b) => b.s - a.s)
          .slice(0, MAX_FILE_MATCHES)
          .map(x => x.path);
      }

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

    async createEntry(path, kind) {
      const abs = folderPath(path);
      if (!abs) throw new Error(`${path} isn't in this project.`);
      assertInProject(abs, path);
      if (existsSync(abs)) throw new Error(`${path} already exists.`);

      if (kind === 'folder') await mkdir(abs, {recursive: true});
      else {
        await mkdir(dirname(abs), {recursive: true});
        // Fails on anything already there, a dangling link included, which a plain write would follow out of the project.
        await writeFile(abs, '', {flag: 'wx'});
      }
    },

    async renamePath(path, name) {
      if (name.includes('\\'))
        throw new Error("A name can't contain a backslash.");
      const file = find(path);
      if (!file) throw new Error(`${path} isn't in this project.`);

      // A plain name renames in place; one with a slash is a destination path, given as for listDir, to move it to.
      const dest = name.includes('/')
        ? folderPath(name)
        : join(dirname(file.absolute), name);

      if (!dest) throw new Error(`${name} isn't in this project.`);
      assertInProject(file.absolute, path);
      assertInProject(dest, name);
      if (dest === file.absolute || dest.startsWith(file.absolute + sep))
        throw new Error("Can't move a folder into itself.");
      // A case-only rename on a case-insensitive disk (macOS's default) finds the file itself at its new name.
      if (existsSync(dest) && !sameFile(dest, file.absolute))
        throw new Error(`${name} already exists.`);
      await rename(file.absolute, dest);
    },

    async duplicatePath(path) {
      const file = find(path);
      if (!file) throw new Error(`${path} isn't in this project.`);
      assertInProject(file.absolute, path);
      const info = await stat(file.absolute);
      const dir = dirname(file.absolute);
      const ext = info.isDirectory() ? '' : extname(file.absolute);
      const base = basename(file.absolute, ext);

      let destName = `${base} copy${ext}`;
      for (let n = 2; existsSync(join(dir, destName)); n++)
        destName = `${base} copy ${n}${ext}`;

      await cp(file.absolute, join(dir, destName), {recursive: true});

      const slash = path.lastIndexOf('/');

      return slash < 0 ? destName : `${path.slice(0, slash + 1)}${destName}`;
    },

    async deletePath(path) {
      const file = find(path);
      if (!file) throw new Error(`${path} isn't in this project.`);
      assertInProject(file.absolute, path);
      const trash = ctx.env.desktop?.trashItem;

      if (trash) await trash(file.absolute);
      else await rm(file.absolute, {recursive: true});
    },

    pagePath(threadId, callId, page) {
      return savedPage(threadId, callId, page);
    },

    async openPage(threadId, callId, page, action) {
      const file = savedPage(threadId, callId, page);
      if (!file) throw new Error("This page isn't saved on disk.");
      const shell = requireDesktop(ctx.env);
      if (action === 'reveal') return shell.showItemInFolder(file);

      // CAS-deduplicated previews store manifest.json instead of raw HTML files on disk;
      // materialize a self-contained HTML file in temp so the browser opens the rendered page.
      if (basename(file) === 'manifest.json') {
        const dir = join(
          store.attachmentsDir(threadId),
          'previews',
          previewKey(callId),
        );

        const html = await standalonePage(dir, page);
        const outDir = join(tmpdir(), 'n8n-loop-previews');
        await mkdir(outDir, {recursive: true});
        const outPath = join(
          outDir,
          `${previewKey(callId)}-${safeFileName(basename(page || 'index.html', '.html'))}.html`,
        );

        await writeFile(outPath, html, 'utf8');
        await shell.openInBrowser(outPath);

        return;
      }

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
