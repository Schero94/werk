import {existsSync} from 'node:fs';
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join, posix} from 'node:path';

import type {BlobStore} from './blob-store';

/**
 * Keeps a local folder mirrored with a `BlobStore` for accounts running on stateless containers (Cloud Run).
 *
 * - On account open (`hydrate`), downloads any blobs under `threads/` and `themes/` into the container's scratch
 *   `dataDir` so all existing sync/async file readers (attachments, previews, code guides, themes) work unchanged.
 * - `syncDir` uploads a directory tree (e.g. after saving a preview or attachment, or before evicting an idle host).
 * - `syncFile` uploads a single file on write.
 */
/** Default account subdirectories mirrored to a `BlobStore` on stateless containers. */
export const DEFAULT_BLOB_PREFIXES = [
  'threads',
  'themes',
  'skills',
  'bots',
  'preview-assets',
] as const;

/**
 * Top-level `threads/<id>.json` and `threads/<id>.journal.jsonl` are legacy file-storage thread logs,
 * already persisted in Postgres (`thread_logs`/`thread_messages`/`thread_events`) and must never be
 * hashed, uploaded, or flushed as blobs. Files inside `threads/<id>/...` (attachments, previews, code guides)
 * are preserved.
 */
export function isLegacyThreadBlobKey(key: string): boolean {
  return /^threads\/[^/]+\.(?:json|journal\.jsonl)$/.test(key);
}

/**
 * Machine-local scratch/cache files inside `threads/<id>/` that must never be synced to cloud blob storage:
 * - `threads/<id>/browser/...`: raw local PNG scratch copies from `browser_screenshot` (the screenshot itself is
 *   already persisted as a downscaled attachment under `threads/<id>/<uuid>.png` via `saveImage`).
 * - `threads/<id>/previews/<key>.thumbs/...`: local thumbnail cache regenerated on demand.
 */
export function isLocalOnlyThreadBlobKey(key: string): boolean {
  return (
    /^threads\/[^/]+\/browser\//.test(key) ||
    /^threads\/[^/]+\/previews\/[^/]+\.thumbs\//.test(key)
  );
}

/** Validates that a blob key is a safe relative POSIX path under one of `DEFAULT_BLOB_PREFIXES`. */
export function isSafeBlobKey(key: string): boolean {
  if (!key || key.startsWith('/') || key.includes('\\') || key.includes('\0')) {
    return false;
  }

  const parts = key.split('/');
  if (parts.some(p => p === '' || p === '.' || p === '..')) return false;
  if (isLegacyThreadBlobKey(key) || isLocalOnlyThreadBlobKey(key)) return false;

  return (DEFAULT_BLOB_PREFIXES as readonly string[]).includes(parts[0]!);
}

/** Walks `dataDir` under `prefixes` and returns `{key, full}` for every non-legacy file. */
export async function walkBlobFiles(
  dataDir: string,
  prefixes: readonly string[] = DEFAULT_BLOB_PREFIXES,
): Promise<{key: string; full: string}[]> {
  const files: {key: string; full: string}[] = [];

  const walk = async (dir: string, relBase: string): Promise<void> => {
    let entries;

    try {
      entries = await readdir(dir, {withFileTypes: true});
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }

    for (const entry of entries) {
      const rel = relBase ? posix.join(relBase, entry.name) : entry.name;
      const full = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (isLocalOnlyThreadBlobKey(`${rel}/`)) continue;
        await walk(full, rel);
      } else if (entry.isFile()) {
        if (isLegacyThreadBlobKey(rel) || isLocalOnlyThreadBlobKey(rel)) {
          continue;
        }

        files.push({key: rel, full});
      }
    }
  };

  for (const prefix of prefixes) {
    const clean = prefix.replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    await walk(join(dataDir, clean), clean);
  }

  return files;
}

/**
 * Small config-like prefixes safe to hydrate eagerly on account open.
 * `threads/` can grow to hundreds of megabytes of attachments/previews and is hydrated lazily on demand.
 */
export const EAGER_BLOB_PREFIXES = ['themes', 'skills', 'bots'] as const;

/** Hydrates a single blob key from `blobs` into `dataDir` on demand if not already present locally. */
export async function ensureBlobHydrated(
  blobs: BlobStore,
  dataDir: string,
  key: string,
): Promise<boolean> {
  const clean = key.replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) return false;
  const full = join(dataDir, ...clean.split('/'));
  if (existsSync(full)) return true;

  const bytes = await blobs.get(clean);
  if (!bytes) return false;
  await mkdir(dirname(full), {recursive: true});
  await writeFile(full, bytes);

  return true;
}

/** Hydrates all blobs for one thread (`threads/<threadId>/`) on demand. */
export async function hydrateThreadBlobs(
  blobs: BlobStore,
  dataDir: string,
  threadId: string,
): Promise<number> {
  if (!threadId || threadId.includes('/') || threadId.includes('..')) return 0;

  return hydrateDataDirFromBlobs(blobs, dataDir, [`threads/${threadId}/`]);
}

/** Deletes every blob stored for one thread (`threads/<id>/`, `.agents/`, `.turns/`, `.imported/`). */
export async function deleteThreadBlobs(
  blobs: BlobStore,
  threadId: string,
): Promise<void> {
  if (!threadId || threadId.includes('/') || threadId.includes('..')) return;
  const prefixes = [
    `threads/${threadId}/`,
    `threads/${threadId}.agents/`,
    `threads/${threadId}.turns/`,
    `threads/${threadId}.imported/`,
  ];

  await Promise.all(prefixes.map(prefix => blobs.deletePrefix(prefix)));
}

export async function hydrateDataDirFromBlobs(
  blobs: BlobStore,
  dataDir: string,
  prefixes: readonly string[] = EAGER_BLOB_PREFIXES.map(p => `${p}/`),
): Promise<number> {
  let count = 0;

  for (const prefix of prefixes) {
    const keys = await blobs.list(prefix);
    const BATCH = 16;

    for (let i = 0; i < keys.length; i += BATCH) {
      await Promise.all(
        keys.slice(i, i + BATCH).map(async key => {
          const full = join(dataDir, key);
          if (existsSync(full)) return;
          const bytes = await blobs.get(key);
          if (!bytes) return;
          await mkdir(dirname(full), {recursive: true});
          await writeFile(full, bytes);
          count++;
        }),
      );
    }
  }

  return count;
}

/**
 * Walks local directories under `dataDir` for `prefixes` (default: `threads/`, `themes/`) and uploads every file to
 * `blobs`. Called on graceful account eviction and server shutdown so stateless containers never lose thread
 * attachments, saved previews, or code guides.
 */
export async function flushDataDirToBlobs(
  blobs: BlobStore,
  dataDir: string,
  prefixes: readonly string[] = DEFAULT_BLOB_PREFIXES,
): Promise<number> {
  const files = await walkBlobFiles(dataDir, prefixes);
  const BATCH = 16;

  for (let i = 0; i < files.length; i += BATCH) {
    await Promise.all(
      files.slice(i, i + BATCH).map(async ({key, full}) => {
        const bytes = await readFile(full);
        await blobs.put(key, bytes);
      }),
    );
  }

  return files.length;
}
