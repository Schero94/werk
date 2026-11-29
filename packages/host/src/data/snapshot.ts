import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join, posix} from 'node:path';

import type {SecretCipher} from '../env';
import type {ThreadData} from '../stores/workspace/types';
import {WORKSPACE_COLLECTIONS} from '../stores/workspace/workspace-records';
import {DEFAULT_BLOB_PREFIXES, isLegacyThreadBlobKey} from './blob-sync';
import {DOCUMENT_NAMES, LOG_PREFIXES} from './copy-storage';
import {mergeProjectRecord, preserveProjectPaths} from './host-bindings';
import type {Storage} from './storage';

/** A full portable snapshot of a Storage instance, transferred between desktop and cloud account on sign-in / sign-out. */
export interface StorageSnapshot {
  version: 1;
  collections: Record<string, unknown[]>;
  documents: Record<string, string>;
  logs: Record<string, unknown[]>;
  threads: Record<string, ThreadData>;
  /** Binary/text files under `threads/`, `themes/`, `skills/`, `bots/` (relative POSIX key → base64 bytes). */
  blobs?: Record<string, string>;
}

/** Summary of what a snapshot import added or updated. */
export interface SnapshotImportCount {
  records: number;
  documents: number;
  logEntries: number;
  threads: number;
  blobs: number;
}

/** Max individual file size included inline in a snapshot (10 MB). */
const MAX_SNAPSHOT_BLOB_BYTES = 10 * 1024 * 1024;
/** Max total raw blob bytes included inline in a snapshot (32 MB, leaves room for JSON/base64 under 50 MB). */
const MAX_SNAPSHOT_TOTAL_BLOB_BYTES = 32 * 1024 * 1024;

function isSafeBlobKey(key: string): boolean {
  if (!key || key.startsWith('/') || key.includes('\\') || key.includes('\0')) {
    return false;
  }

  const parts = key.split('/');
  if (parts.some(p => p === '' || p === '.' || p === '..')) return false;

  return (DEFAULT_BLOB_PREFIXES as readonly string[]).includes(parts[0]!);
}

/**
 * Collects files under `DEFAULT_BLOB_PREFIXES` (`threads/`, `themes/`, `skills/`, `bots/`) from `dataDir` as
 * base64-encoded entries. Skips missing directories and stops adding files if the total budget would be exceeded.
 */
export async function exportDataDirBlobs(
  dataDir: string,
  prefixes: readonly string[] = DEFAULT_BLOB_PREFIXES,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let totalBytes = 0;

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
        await walk(full, rel);
      } else if (entry.isFile()) {
        if (isLegacyThreadBlobKey(rel)) continue;
        const bytes = await readFile(full);
        if (bytes.byteLength > MAX_SNAPSHOT_BLOB_BYTES) continue;

        if (totalBytes + bytes.byteLength > MAX_SNAPSHOT_TOTAL_BLOB_BYTES) {
          continue;
        }

        totalBytes += bytes.byteLength;
        out[rel] = bytes.toString('base64');
      }
    }
  };

  for (const prefix of prefixes) {
    const clean = prefix.replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    await walk(join(dataDir, clean), clean);
  }

  return out;
}

/**
 * Writes snapshot blobs back into `dataDir`.
 * - `mode: 'merge'`: writes only files that do not already exist on disk.
 * - `mode: 'replace'`: overwrites existing files so local matches the account.
 */
export async function importDataDirBlobs(
  dataDir: string,
  blobs: Record<string, string> | undefined,
  mode: 'merge' | 'replace',
): Promise<number> {
  if (!blobs) return 0;
  let count = 0;

  for (const [key, b64] of Object.entries(blobs)) {
    if (!isSafeBlobKey(key) || typeof b64 !== 'string') continue;
    const full = join(dataDir, ...key.split('/'));

    if (mode === 'merge') {
      try {
        await readFile(full);
        continue;
      } catch {
        // File does not exist yet — write it below.
      }
    }

    await mkdir(dirname(full), {recursive: true});
    await writeFile(full, Buffer.from(b64, 'base64'));
    count++;
  }

  return count;
}

interface Listing {
  documents: {names?(): Promise<string[]>};
  threadLog: {ids?(): Promise<string[]>};
}

/**
 * Re-encrypts `auth.json` values from `fromCipher` to `toCipher` so secrets are always plaintext on the wire (over TLS
 * or loopback) when leaving a host and re-encrypted with the destination host's cipher when landing.
 */
function transformAuthJson(
  text: string,
  transform: (value: string) => string,
): string {
  try {
    const parsed = JSON.parse(text) as {
      credentials?: Record<string, string>;
      daytona?: {apiKey?: string; gitToken?: string};
      mcpSecrets?: Record<string, string>;
      mcpAuth?: Record<string, string>;
    };

    const mapRecord = (rec?: Record<string, string>) => {
      if (!rec) return rec;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(rec)) out[k] = transform(v);

      return out;
    };

    const next = {
      ...parsed,
      ...(parsed.credentials && {credentials: mapRecord(parsed.credentials)}),
      ...(parsed.daytona && {
        daytona: {
          ...(parsed.daytona.apiKey !== undefined && {
            apiKey: transform(parsed.daytona.apiKey),
          }),
          ...(parsed.daytona.gitToken !== undefined && {
            gitToken: transform(parsed.daytona.gitToken),
          }),
        },
      }),
      ...(parsed.mcpSecrets && {mcpSecrets: mapRecord(parsed.mcpSecrets)}),
      ...(parsed.mcpAuth && {mcpAuth: mapRecord(parsed.mcpAuth)}),
    };

    return JSON.stringify(next, null, 2);
  } catch {
    return text;
  }
}

/**
 * Exports everything in `storage` into a JSON-serialisable snapshot. If `decrypt` is given, `auth.json` values are
 * decrypted so another host with a different cipher can re-encrypt them on import. If `dataDir` is given, binary/text
 * files under `threads/`, `themes/`, `skills/`, and `bots/` are also bundled.
 */
export async function exportStorageSnapshot(
  storage: Storage,
  decrypt?: Pick<SecretCipher, 'decrypt'>,
  dataDir?: string,
): Promise<StorageSnapshot> {
  const collections: Record<string, unknown[]> = {};

  for (const {kind} of WORKSPACE_COLLECTIONS) {
    // Per-device selection is local to each machine; omit it so signing in doesn't clobber another device's active tab.
    if (kind === 'selection') continue;
    collections[kind] = await storage.workspace.load(kind);
  }

  const listing = storage as Storage & Listing;

  const names = new Set<string>([
    ...DOCUMENT_NAMES,
    ...((await listing.documents.names?.()) ?? []),
  ]);

  const documents: Record<string, string> = {};

  for (const name of names) {
    if (name === 'storage-gc.json') continue;
    const text = await storage.documents.read(name);
    if (text === undefined) continue;
    documents[name] =
      name === 'auth.json' && decrypt
        ? transformAuthJson(text, v => {
            try {
              return decrypt.decrypt(v) ?? v;
            } catch {
              return v;
            }
          })
        : text;
  }

  const streamLists = await Promise.all(
    LOG_PREFIXES.map(p => storage.logs.streams(p)),
  );

  const logs: Record<string, unknown[]> = {};

  for (const stream of new Set(streamLists.flat())) {
    const entries = await storage.logs.read(stream);
    if (entries.length > 0) logs[stream] = entries;
  }

  const threadIds = new Set<string>([
    ...((collections.threads as {id: string}[] | undefined) ?? []).map(
      t => t.id,
    ),
    ...((await listing.threadLog.ids?.()) ?? []),
  ]);

  const threads: Record<string, ThreadData> = {};

  for (const id of threadIds) {
    if ((await storage.threadLog.version(id)) === 0) continue;
    threads[id] = await storage.threadLog.read(id);
  }

  const blobs = dataDir ? await exportDataDirBlobs(dataDir) : undefined;

  return {
    version: 1,
    collections,
    documents,
    logs,
    threads,
    ...(blobs && Object.keys(blobs).length > 0 && {blobs}),
  };
}

/**
 * Checks whether `incoming` is strictly newer than `existing` (by `updatedAt`), so re-signing-in after working locally
 * preserves edits made while signed out without overwriting newer cloud records.
 */
function isNewerRecord(
  incoming: {id: string; updatedAt?: unknown},
  existing: {id: string; updatedAt?: unknown},
): boolean {
  return (
    typeof incoming.updatedAt === 'number' &&
    typeof existing.updatedAt === 'number' &&
    incoming.updatedAt > existing.updatedAt
  );
}

/**
 * Imports a `StorageSnapshot` into `target`.
 * - `mode: 'merge'` (sign-in upload): adds missing projects/threads/documents/logs, updates existing records when the
 *   incoming copy has a newer `updatedAt`, and updates existing thread journals when the incoming copy has more events.
 * - `mode: 'replace'` (sign-out copy-down): replaces `target`'s records, documents, logs, and threads with the
 *   snapshot so the local database matches the account cleanly.
 * If `dataDir` is given and `snapshot.blobs` is present, also restores files under `threads/`, `themes/`, `skills/`,
 * and `bots/`.
 */
export async function importStorageSnapshot(
  target: Storage,
  snapshot: StorageSnapshot,
  mode: 'merge' | 'replace',
  encrypt?: Pick<SecretCipher, 'encrypt'>,
  dataDir?: string,
): Promise<SnapshotImportCount> {
  const count: SnapshotImportCount = {
    records: 0,
    documents: 0,
    logEntries: 0,
    threads: 0,
    blobs: 0,
  };

  for (const {kind} of WORKSPACE_COLLECTIONS) {
    if (kind === 'selection') continue;
    const incoming = (snapshot.collections[kind] ?? []) as {
      id: string;
      updatedAt?: unknown;
    }[];

    if (mode === 'replace') {
      const existing = (await target.workspace.load(kind)) as {id: string}[];
      const existingById = new Map(existing.map(r => [r.id, r]));
      const incomingIds = new Set(incoming.map(r => r.id));
      const toDelete = existing
        .map(r => r.id)
        .filter(id => !incomingIds.has(id));

      const toPut =
        kind === 'projects'
          ? incoming.map(r =>
              preserveProjectPaths(r as never, existingById.get(r.id) as never),
            )
          : incoming;

      await target.workspace.write({
        [kind]: {
          put: toPut,
          delete: toDelete,
          order: incoming.map(r => r.id),
        },
      });

      count.records += incoming.length;
    } else {
      const existing = (await target.workspace.load(kind)) as {
        id: string;
        updatedAt?: unknown;
      }[];

      const existingById = new Map(existing.map(r => [r.id, r]));
      const toPut: {id: string; updatedAt?: unknown}[] = [];
      const addedIds: string[] = [];

      for (const rec of incoming) {
        const prev = existingById.get(rec.id);

        if (!prev) {
          toPut.push(rec);
          addedIds.push(rec.id);
        } else if (kind === 'projects') {
          const merged = mergeProjectRecord(rec as never, prev as never);
          if (merged) toPut.push(merged);
        } else if (isNewerRecord(rec, prev)) {
          toPut.push(rec);
        }
      }

      if (toPut.length > 0) {
        await target.workspace.write({
          [kind]: {
            put: toPut,
            delete: [],
            order: [...existing.map(r => r.id), ...addedIds],
          },
        });

        count.records += toPut.length;
      }
    }
  }

  for (const [name, rawText] of Object.entries(snapshot.documents)) {
    const text =
      name === 'auth.json' && encrypt
        ? transformAuthJson(rawText, v => encrypt.encrypt(v))
        : rawText;

    if (mode === 'merge') {
      const existing = await target.documents.read(name);
      if (existing !== undefined) continue;
    }

    await target.documents.write(name, text);
    count.documents++;
  }

  for (const [stream, entries] of Object.entries(snapshot.logs)) {
    if (entries.length === 0) continue;

    if (mode === 'merge') {
      const existing = await target.logs.read(stream);
      if (existing.length >= entries.length) continue;
    }

    await target.logs.replace(stream, entries);
    count.logEntries += entries.length;
  }

  for (const [id, data] of Object.entries(snapshot.threads)) {
    if (mode === 'merge' && (await target.threadLog.version(id)) !== 0) {
      const existing = await target.threadLog.read(id);
      const existingLen = existing.events?.length ?? 0;
      const incomingLen = data.events?.length ?? 0;
      if (incomingLen <= existingLen) continue;
    }

    await target.threadLog.write(id, data);
    count.threads++;
  }

  if (dataDir && snapshot.blobs) {
    count.blobs = await importDataDirBlobs(dataDir, snapshot.blobs, mode);
  }

  return count;
}
