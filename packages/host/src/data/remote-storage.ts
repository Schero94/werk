import {decodeWire, encodeWire} from '@n8n-loop/protocol/host-api/wire';

import type {ThreadData} from '../stores/workspace/types';
import type {JournalEntry} from '../threads/thread-recovery';
import type {Batch} from './backend';
import type {BlobStore} from './blob-store';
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
}

/**
 * A `Storage` implementation backed by a remote cloud account server's Cloud SQL database via `POST /api/storage`.
 * Gives a signed-in desktop host direct, single-source-of-truth access to Cloud SQL while keeping local execution
 * (local files, git, worktrees, terminals, stdio MCPs) on the user's machine.
 */
export function createRemoteStorage(options: RemoteStorageOptions): Storage {
  const base = options.serverUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetch ?? globalThis.fetch;

  const call = async <T>(op: string, ...args: unknown[]): Promise<T> => {
    const res = await fetchImpl(`${base}${STORAGE_RPC_PATH}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.token}`,
        'content-type': 'application/json',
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

  const blobs: BlobStore | undefined =
    options.blobs === false
      ? undefined
      : {
          get: async key => {
            const bytes = await call<Uint8Array | undefined>('blobs.get', key);

            return bytes ? Buffer.from(bytes) : undefined;
          },
          put: async (key, bytes, contentType) => {
            await call('blobs.put', key, new Uint8Array(bytes), contentType);
          },
          delete: async key => {
            await call('blobs.delete', key);
          },
          list: prefix => call<string[]>('blobs.list', prefix),
          deletePrefix: async prefix => {
            await call('blobs.deletePrefix', prefix);
          },
        };

  return {
    accountMcp: true,
    ...(blobs && {blobs}),
    workspace: {
      load: kind => call<unknown[]>('workspace.load', kind),
      write: async batch => {
        await call('workspace.write', batch);
      },
      collectionVersion: kind =>
        call<number>('workspace.collectionVersion', kind),
      nextEpoch: () => call<string>('workspace.nextEpoch'),
      flush: async () => {
        await call('workspace.flush');
      },
    },
    threadLog: {
      read: id => call<ThreadData>('threadLog.read', id),
      readEvents: id => call('threadLog.readEvents', id),
      readHistory: id => call('threadLog.readHistory', id),
      write: async (id, data) => {
        await call('threadLog.write', id, data);
      },
      writeBatch: async entries => {
        await call('threadLog.writeBatch', entries);
      },
      journal: id => call<JournalEntry[]>('threadLog.journal', id),
      appendJournal: async (id, entry) => {
        await call('threadLog.appendJournal', id, entry);
      },
      clearJournal: async id => {
        await call('threadLog.clearJournal', id);
      },
      writtenElsewhere: (id, journal) =>
        call<boolean>('threadLog.writtenElsewhere', id, journal),
      version: id => call<number>('threadLog.version', id),
      eventsVersion: id => call<string>('threadLog.eventsVersion', id),
      size: id => call<number>('threadLog.size', id),
      remove: async id => {
        await call('threadLog.remove', id);
      },
      ids: () => call<string[]>('threadLog.ids'),
      acquireLease: (id, owner, ttlMs, now) =>
        call<boolean>('threadLog.acquireLease', id, owner, ttlMs, now),
      releaseLease: async (id, owner) => {
        await call('threadLog.releaseLease', id, owner);
      },
      leaseOwner: (id, now) =>
        call<string | null>('threadLog.leaseOwner', id, now),
    },
    documents: {
      read: name => call<string | undefined>('documents.read', name),
      write: async (name, text) => {
        await call('documents.write', name, text);
      },
      version: name => call<number>('documents.version', name),
      setAside: async (name, reason) => {
        await call('documents.setAside', name, reason);
      },
    },
    logs: {
      append: async (stream, entries) => {
        await call('logs.append', stream, entries);
      },
      replace: async (stream, entries) => {
        await call('logs.replace', stream, entries);
      },
      read: stream => call('logs.read', stream),
      streams: prefix => call<string[]>('logs.streams', prefix),
    },
    tombstones: kind => call('tombstones', kind),
    pruneTombstones: olderThanMs =>
      call<number>('pruneTombstones', olderThanMs),
    compact: async mode => {
      await call('compact', mode);
    },
    close: async () => {},
  };
}
