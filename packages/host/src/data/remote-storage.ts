import {randomUUID} from 'node:crypto';

import type {CoreEvent} from '@n8n-loop/protocol';
import {decodeWire, encodeWire} from '@n8n-loop/protocol/host-api/wire';

import type {ThreadData} from '../stores/workspace/types';
import type {JournalEntry} from '../threads/thread-recovery';
import type {Batch} from './backend';
import type {BlobStore} from './blob-store';
import type {ThreadSearchHit, ThreadSearchOptions} from './pg/search-text';
import {RevConflict} from './record';
import type {Storage} from './storage';

/** HTTP path on the account server exposing authenticated `Storage` RPC operations. */
export const STORAGE_RPC_PATH = '/api/storage';

export interface StorageRpcRequest {
  op: string;
  args: unknown[];
}

export type StorageRpcResponse =
  | {ok: true; value: unknown}
  | {
      ok: false;
      error: string;
      code?: 'REV_CONFLICT';
      kind?: string;
      id?: string;
      expected?: number;
      actual?: number | null;
    };

/** Serializes an error thrown by `dispatchStorageRpc`, preserving `RevConflict` metadata across HTTP. */
export function serializeStorageRpcError(err: unknown): StorageRpcResponse {
  if (err instanceof RevConflict) {
    return {
      ok: false,
      error: err.message,
      code: 'REV_CONFLICT',
      kind: err.kind,
      id: err.id,
      expected: err.expected,
      actual: err.actual,
    };
  }

  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err),
  };
}

/**
 * Executes a single `Storage` RPC operation against a local/Postgres `Storage` instance.
 * Used by the cloud account server (`POST /api/storage`) so signed-in desktop hosts can read and write directly to
 * Cloud SQL as their single source of truth while running local threads on the user's machine.
 */
export async function dispatchStorageRpc(
  storage: Storage,
  op: string,
  args: unknown[],
): Promise<unknown> {
  switch (op) {
    // --- workspace: DataBackend ---
    case 'workspace.load':
      return storage.workspace.load(String(args[0]));
    case 'workspace.write':
      await storage.workspace.write(args[0] as Batch);

      return null;
    case 'workspace.collectionVersion':
      return storage.workspace.collectionVersion
        ? storage.workspace.collectionVersion(String(args[0]))
        : 0;
    case 'workspace.nextEpoch':
      return storage.workspace.nextEpoch
        ? storage.workspace.nextEpoch()
        : String(Date.now());
    case 'workspace.flush':
      await storage.workspace.flush();

      return null;

    // --- threadLog: ThreadLog ---
    case 'threadLog.read':
      return storage.threadLog.read(String(args[0]));
    case 'threadLog.readEvents':
      return storage.threadLog.readEvents
        ? storage.threadLog.readEvents(String(args[0]))
        : (await storage.threadLog.read(String(args[0]))).events;
    case 'threadLog.readHistory':
      return storage.threadLog.readHistory
        ? storage.threadLog.readHistory(String(args[0]))
        : (await storage.threadLog.read(String(args[0]))).history;
    case 'threadLog.write':
      await storage.threadLog.write(String(args[0]), args[1] as ThreadData);

      return null;

    case 'threadLog.writeBatch': {
      const entries = args[0] as readonly {id: string; data: ThreadData}[];

      if (storage.threadLog.writeBatch) {
        await storage.threadLog.writeBatch(entries);
      } else {
        for (const e of entries) await storage.threadLog.write(e.id, e.data);
      }

      return null;
    }

    case 'threadLog.journal':
      return storage.threadLog.journal(String(args[0]));
    case 'threadLog.appendJournal':
      await storage.threadLog.appendJournal(
        String(args[0]),
        args[1] as JournalEntry,
      );

      return null;
    case 'threadLog.clearJournal':
      await storage.threadLog.clearJournal(String(args[0]));

      return null;
    case 'threadLog.writtenElsewhere':
      return storage.threadLog.writtenElsewhere(
        String(args[0]),
        args[1] as JournalEntry[],
      );
    case 'threadLog.version':
      return storage.threadLog.version(String(args[0]));
    case 'threadLog.eventsVersion':
      return storage.threadLog.eventsVersion(String(args[0]));
    case 'threadLog.size':
      return storage.threadLog.size(String(args[0]));
    case 'threadLog.remove':
      await storage.threadLog.remove(String(args[0]));

      return null;
    case 'threadLog.ids':
      return storage.threadLog.ids ? storage.threadLog.ids() : [];
    case 'threadLog.journalIds':
      return storage.threadLog.journalIds
        ? storage.threadLog.journalIds()
        : null;

    case 'threadLog.readEventsWithMeta': {
      const id = String(args[0]);
      if (storage.threadLog.readEventsWithMeta)
        return storage.threadLog.readEventsWithMeta(id);
      const [events, journal, version, size] = await Promise.all([
        storage.threadLog.readEvents
          ? storage.threadLog.readEvents(id)
          : storage.threadLog.read(id).then(d => d.events),
        storage.threadLog.journal(id),
        storage.threadLog.version(id),
        storage.threadLog.size(id),
      ]);

      return {events, journal, version, size};
    }

    case 'threadLog.acquireLease':
      return storage.threadLog.acquireLease
        ? storage.threadLog.acquireLease(
            String(args[0]),
            String(args[1]),
            Number(args[2]),
            args[3] !== undefined ? Number(args[3]) : undefined,
          )
        : true;
    case 'threadLog.releaseLease':
      if (storage.threadLog.releaseLease) {
        await storage.threadLog.releaseLease(String(args[0]), String(args[1]));
      }

      return null;
    case 'threadLog.leaseOwner':
      return storage.threadLog.leaseOwner
        ? storage.threadLog.leaseOwner(
            String(args[0]),
            args[1] !== undefined ? Number(args[1]) : undefined,
          )
        : null;
    case 'threadLog.search':
      return storage.threadLog.search
        ? storage.threadLog.search(args[0] as ThreadSearchOptions)
        : [];
    case 'threadLog.backfillSearchText':
      return storage.threadLog.backfillSearchText
        ? storage.threadLog.backfillSearchText(
            args[0] !== undefined ? Number(args[0]) : undefined,
          )
        : 0;

    // --- documents: DocumentStore ---
    case 'documents.read':
      return storage.documents.read(String(args[0]));
    case 'documents.write':
      await storage.documents.write(String(args[0]), String(args[1]));

      return null;
    case 'documents.version':
      return storage.documents.version(String(args[0]));
    case 'documents.setAside':
      await storage.documents.setAside(String(args[0]), String(args[1]));

      return null;

    // --- logs: EntryLog ---
    case 'logs.append':
      await storage.logs.append(String(args[0]), args[1] as readonly unknown[]);

      return null;
    case 'logs.replace':
      await storage.logs.replace(
        String(args[0]),
        args[1] as readonly unknown[],
      );

      return null;
    case 'logs.read':
      return storage.logs.read(String(args[0]));
    case 'logs.streams':
      return storage.logs.streams(String(args[0]));

    // --- blobs: BlobStore ---
    case 'blobs.get': {
      if (!storage.blobs) return undefined;
      const bytes = await storage.blobs.get(String(args[0]));

      return bytes ? new Uint8Array(bytes) : undefined;
    }

    case 'blobs.put': {
      if (!storage.blobs) return null;
      await storage.blobs.put(
        String(args[0]),
        args[1] as Uint8Array,
        args[2] !== undefined ? String(args[2]) : undefined,
      );

      return null;
    }

    case 'blobs.delete':
      if (storage.blobs) await storage.blobs.delete(String(args[0]));

      return null;
    case 'blobs.list':
      return storage.blobs ? storage.blobs.list(String(args[0])) : [];
    case 'blobs.deletePrefix':
      if (storage.blobs) await storage.blobs.deletePrefix(String(args[0]));

      return null;

    // --- tombstones & maintenance ---
    case 'tombstones':
      return storage.tombstones
        ? storage.tombstones(
            args[0] !== undefined ? String(args[0]) : undefined,
          )
        : [];
    case 'pruneTombstones':
      return storage.pruneTombstones
        ? storage.pruneTombstones(Number(args[0]))
        : 0;
    case 'compact':
      if (storage.compact) {
        await storage.compact(args[0] as 'standard' | 'full' | undefined);
      }

      return null;

    default:
      throw new Error(`Unknown storage RPC operation: ${op}`);
  }
}

export interface RemoteStorageOptions {
  /** Base URL of the account server (e.g. `https://app.n8nloop.com`). */
  serverUrl: string;
  /** Bearer session token authenticating the signed-in account. */
  token: string;
  /** Optional custom fetch implementation (useful in tests). */
  fetch?: typeof fetch;
  /** Called if the server returns 401 Unauthorized. */
  onUnauthorized?: () => void;
  /** Whether to expose a remote `BlobStore` via `blobs.*` RPC operations (default: true). */
  blobs?: boolean;
  /** Short TTL (ms) for read-cache entries; 0 disables TTL caching (default: 2000). */
  cacheTtlMs?: number;
  /** Maximum cached read entries before LRU eviction (default: 256). */
  maxCacheEntries?: number;
  /** Max retries for transient 5xx/network errors on idempotent reads (default: 2). */
  readRetries?: number;
  /** Stable client origin id sent via `x-loop-origin` so the sync watcher ignores self-echoes. */
  origin?: string;
}

export interface RemoteStorage extends Storage {
  /** Stable client origin id attached to outbound storage RPC writes. */
  readonly origin: string;
  /** Clears cached remote reads (called when cloud SSE push signals another device wrote). */
  invalidateCache(
    scope?: 'all' | 'workspace' | 'documents' | {threadId: string},
  ): void;
}

function cloneValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  return structuredClone(value);
}

function isTransientReadError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = err instanceof Error ? err.message : String(err);

  return /\((502|503|504)\)|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up/i.test(
    msg,
  );
}

/**
 * A `Storage` implementation backed by a remote cloud account server's Cloud SQL database via `POST /api/storage`.
 * Gives a signed-in desktop host direct, single-source-of-truth access to Cloud SQL while keeping local execution
 * (local files, git, worktrees, terminals, stdio MCPs) on the user's machine.
 *
 * Includes in-flight read coalescing, bounded short-TTL read caching (invalidated on local writes or SSE push),
 * and automatic transient retries for idempotent read operations.
 */
export function createRemoteStorage(
  options: RemoteStorageOptions,
): RemoteStorage {
  const base = options.serverUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const cacheTtlMs = options.cacheTtlMs ?? 2_000;
  const maxCacheEntries = options.maxCacheEntries ?? 256;
  const readRetries = options.readRetries ?? 2;
  const origin = options.origin ?? randomUUID();

  const inflight = new Map<string, Promise<unknown>>();
  const cache = new Map<string, {value: unknown; expiresAt: number}>();
  let cacheGen = 0;

  const cacheGet = <T>(key: string): {hit: true; value: T} | {hit: false} => {
    if (cacheTtlMs <= 0) return {hit: false};
    const entry = cache.get(key);
    if (!entry) return {hit: false};

    if (Date.now() > entry.expiresAt) {
      cache.delete(key);

      return {hit: false};
    }

    // Touch for LRU ordering.
    cache.delete(key);
    cache.set(key, entry);

    return {hit: true, value: cloneValue(entry.value as T)};
  };

  const cacheSet = (key: string, value: unknown, gen: number): void => {
    if (cacheTtlMs <= 0 || gen !== cacheGen) return;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, {
      value: cloneValue(value),
      expiresAt: Date.now() + cacheTtlMs,
    });

    while (cache.size > maxCacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  const invalidateByPrefix = (prefixes: readonly string[]): void => {
    cacheGen++;

    for (const key of cache.keys()) {
      if (prefixes.some(p => key.startsWith(p))) cache.delete(key);
    }
  };

  const invalidateCache: RemoteStorage['invalidateCache'] = (scope = 'all') => {
    cacheGen++;

    if (scope === 'all') {
      cache.clear();

      return;
    }

    if (scope === 'workspace') {
      invalidateByPrefix(['workspace.', 'tombstones:']);

      return;
    }

    if (scope === 'documents') {
      invalidateByPrefix(['documents.']);

      return;
    }

    const threadNeedle = JSON.stringify(scope.threadId);

    for (const key of cache.keys()) {
      if (
        key.startsWith('threadLog.ids:') ||
        (key.startsWith('threadLog.') && key.includes(threadNeedle))
      ) {
        cache.delete(key);
      }
    }
  };

  const rawCall = async <T>(op: string, args: unknown[]): Promise<T> => {
    const res = await fetchImpl(`${base}${STORAGE_RPC_PATH}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.token}`,
        'content-type': 'application/json',
        'x-loop-origin': origin,
      },
      body: JSON.stringify({op, args: encodeWire(args)}),
    });

    if (res.status === 401) {
      options.onUnauthorized?.();
      throw new Error('Account session expired. Please sign in again.');
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Cloud storage RPC ${op} failed (${res.status})${text ? `: ${text}` : ''}`,
      );
    }

    const body = (await res.json()) as StorageRpcResponse;

    if (!body.ok) {
      if (
        body.code === 'REV_CONFLICT' &&
        typeof body.kind === 'string' &&
        typeof body.id === 'string' &&
        typeof body.expected === 'number'
      ) {
        throw new RevConflict(
          body.kind,
          body.id,
          body.expected,
          body.actual ?? null,
        );
      }

      throw new Error(body.error || `Cloud storage RPC ${op} failed.`);
    }

    return decodeWire(body.value) as T;
  };

  const call = <T>(op: string, ...args: unknown[]): Promise<T> =>
    rawCall<T>(op, args);

  const readCall = <T>(
    op: string,
    useCache: boolean,
    ...args: unknown[]
  ): Promise<T> => {
    const key = `${op}:${JSON.stringify(args)}`;

    if (useCache) {
      const cached = cacheGet<T>(key);
      if (cached.hit) return Promise.resolve(cached.value);
    }

    const existing = inflight.get(key);
    if (existing) return existing.then(v => cloneValue(v as T));

    const startGen = cacheGen;
    const promise = (async () => {
      let lastErr: unknown;

      for (let attempt = 0; attempt <= readRetries; attempt++) {
        try {
          const val = await rawCall<T>(op, args);
          if (useCache) cacheSet(key, val, startGen);

          return val;
        } catch (err) {
          lastErr = err;

          if (attempt < readRetries && isTransientReadError(err)) {
            await new Promise(r => setTimeout(r, 200 * (attempt + 1)));
            continue;
          }

          throw err;
        }
      }

      throw lastErr;
    })().finally(() => {
      inflight.delete(key);
    });

    inflight.set(key, promise);

    return promise.then(v => cloneValue(v));
  };

  const blobs: BlobStore | undefined =
    options.blobs === false
      ? undefined
      : {
          get: async key => {
            const bytes = await readCall<Uint8Array | undefined>(
              'blobs.get',
              true,
              key,
            );

            return bytes ? Buffer.from(bytes) : undefined;
          },
          put: async (key, bytes, contentType) => {
            invalidateByPrefix(['blobs.']);
            await call('blobs.put', key, new Uint8Array(bytes), contentType);
          },
          delete: async key => {
            invalidateByPrefix(['blobs.']);
            await call('blobs.delete', key);
          },
          list: prefix => readCall<string[]>('blobs.list', true, prefix),
          deletePrefix: async prefix => {
            invalidateByPrefix(['blobs.']);
            await call('blobs.deletePrefix', prefix);
          },
        };

  return {
    accountMcp: true,
    origin,
    invalidateCache,
    ...(blobs && {blobs}),
    workspace: {
      load: kind => readCall<unknown[]>('workspace.load', true, kind),
      write: async batch => {
        invalidateCache('workspace');
        await call('workspace.write', batch);
      },
      collectionVersion: kind =>
        readCall<number>('workspace.collectionVersion', true, kind),
      nextEpoch: () => call<string>('workspace.nextEpoch'),
      flush: async () => {
        await call('workspace.flush');
      },
    },
    threadLog: {
      read: id => readCall<ThreadData>('threadLog.read', true, id),
      readEvents: id => readCall('threadLog.readEvents', true, id),
      readHistory: id => readCall('threadLog.readHistory', true, id),
      write: async (id, data) => {
        invalidateCache({threadId: id});
        invalidateByPrefix(['threadLog.ids:']);
        await call('threadLog.write', id, data);
      },
      writeBatch: async entries => {
        invalidateByPrefix(['threadLog.']);
        await call('threadLog.writeBatch', entries);
      },
      journal: id => readCall<JournalEntry[]>('threadLog.journal', false, id),
      appendJournal: async (id, entry) => {
        invalidateCache({threadId: id});
        await call('threadLog.appendJournal', id, entry);
      },
      clearJournal: async id => {
        invalidateCache({threadId: id});
        await call('threadLog.clearJournal', id);
      },
      writtenElsewhere: (id, journal) =>
        call<boolean>('threadLog.writtenElsewhere', id, journal),
      version: id => readCall<number>('threadLog.version', true, id),
      eventsVersion: id =>
        readCall<string>('threadLog.eventsVersion', true, id),
      size: id => readCall<number>('threadLog.size', true, id),
      remove: async id => {
        invalidateCache({threadId: id});
        invalidateByPrefix(['threadLog.ids:']);
        await call('threadLog.remove', id);
      },
      ids: () => readCall<string[]>('threadLog.ids', true),
      journalIds: () => readCall<string[]>('threadLog.journalIds', false),
      readEventsWithMeta: id =>
        readCall<{
          events: CoreEvent[];
          journal: JournalEntry[];
          version: number;
          size: number;
        }>('threadLog.readEventsWithMeta', false, id),
      acquireLease: (id, owner, ttlMs, now) =>
        call<boolean>('threadLog.acquireLease', id, owner, ttlMs, now),
      releaseLease: async (id, owner) => {
        await call('threadLog.releaseLease', id, owner);
      },
      leaseOwner: (id, now) =>
        call<string | null>('threadLog.leaseOwner', id, now),
      search: options =>
        readCall<ThreadSearchHit[]>('threadLog.search', false, options),
      backfillSearchText: batchSize =>
        call<number>('threadLog.backfillSearchText', batchSize),
    },
    documents: {
      read: name => readCall<string | undefined>('documents.read', true, name),
      write: async (name, text) => {
        invalidateCache('documents');
        await call('documents.write', name, text);
      },
      version: name => readCall<number>('documents.version', true, name),
      setAside: async (name, reason) => {
        invalidateCache('documents');
        await call('documents.setAside', name, reason);
      },
    },
    logs: {
      append: async (stream, entries) => {
        invalidateByPrefix(['logs.']);
        await call('logs.append', stream, entries);
      },
      replace: async (stream, entries) => {
        invalidateByPrefix(['logs.']);
        await call('logs.replace', stream, entries);
      },
      read: stream => readCall('logs.read', true, stream),
      streams: prefix => readCall<string[]>('logs.streams', true, prefix),
    },
    tombstones: kind => readCall('tombstones', true, kind),
    pruneTombstones: olderThanMs => {
      invalidateCache('workspace');

      return call<number>('pruneTombstones', olderThanMs);
    },
    compact: async mode => {
      invalidateCache('all');
      await call('compact', mode);
    },
    close: async () => {
      cache.clear();
      inflight.clear();
    },
  };
}
