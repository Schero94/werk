import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

import {
  BindingBackend,
  type BlobStore,
  createHost,
  type Dispatcher,
  exportStorageSnapshot,
  flushDataDirToBlobs,
  type Host,
  hostId,
  hydrateDataDirFromBlobs,
  importStorageSnapshot,
  KeyCipher,
  migrate,
  type OAuthCallback,
  pgStorage,
  PrefixedBlobStore,
  previewHandler,
  ServerSql,
  type SnapshotImportCount,
  stagedDir,
  type Storage,
  type StorageSnapshot,
  threadAttachmentsDir,
} from '@n8n-loop/host';
import {type CloudProvider, localBoxes} from '@n8n-loop/sandbox';

import {type ServerConfig, serverEnv} from './env';
import {noAppHandlers} from './no-app';

/** Default time an inactive account host stays warm in memory before eviction. */
const DEFAULT_IDLE_MS = 30 * 60 * 1000;
/** How often the sweeper checks for idle hosts (clamped to `idleMs / 2` in tests). */
const DEFAULT_SWEEP_MS = 60 * 1000;

/** One account's host, running while anyone on it is connected. */
export interface AccountHost {
  host: Host;
  dispatcher: Dispatcher;
  preview: (req: Request) => Promise<Response>;
  storage: Storage;
  /** Local scratch folder holding hydrated blobs for this account. */
  dataDir: string;
  /** Account-scoped blob store when configured (e.g. GCS on Cloud Run). */
  blobs?: BlobStore;
}

interface Entry {
  account: AccountHost;
  lastUsedAt: number;
}

/** An account's tables live in a schema of their own, so one account can never read another's rows. */
export const accountSchema = (accountId: string) => {
  if (!/^[0-9a-f]{16}$/.test(accountId))
    throw new Error(`Invalid account id "${accountId}".`);

  return `acct_${accountId}`;
};

/**
 * A host per account, started the first time the account is used and kept warm until idle or the server stops.
 * Its records, documents and conversations are in Postgres under the account's schema; when a `BlobStore` is
 * configured (GCS on Cloud Run), attachments, saved previews, code guides and themes are hydrated on open and flushed
 * back on idle eviction or shutdown so containers stay stateless.
 */
export class AccountHosts {
  private hosts = new Map<string, Entry>();
  private opening = new Map<string, Promise<AccountHost>>();
  private sweepTimer?: ReturnType<typeof setInterval>;
  private readonly idleMs: number;
  private readonly now: () => number;

  constructor(
    private readonly config: Pick<
      ServerConfig,
      'dataDir' | 'secretKey' | 'databaseUrl'
    > &
      Partial<Pick<ServerConfig, 'sandbox' | 'hostIdleMs'>>,
    private readonly options: {
      cloudProvider?: CloudProvider;
      loadCatalog?: boolean;
      mcpOAuthCallback?: OAuthCallback;
      blobs?: BlobStore;
      now?: () => number;
    } = {},
  ) {
    this.idleMs = config.hostIdleMs ?? DEFAULT_IDLE_MS;
    this.now = options.now ?? Date.now;

    if (this.idleMs > 0) {
      const interval = Math.max(
        50,
        Math.min(DEFAULT_SWEEP_MS, Math.floor(this.idleMs / 2)),
      );

      this.sweepTimer = setInterval(() => {
        void this.evictIdle();
      }, interval);

      this.sweepTimer.unref();
    }
  }

  /** Number of account hosts currently warm in memory. */
  get size(): number {
    return this.hosts.size;
  }

  /** Whether an account's host is currently warm in memory. */
  has(accountId: string): boolean {
    return this.hosts.has(accountId);
  }

  get(accountId: string): Promise<AccountHost> {
    const running = this.hosts.get(accountId);

    if (running) {
      running.lastUsedAt = this.now();

      return Promise.resolve(running.account);
    }

    const inFlight = this.opening.get(accountId);
    if (inFlight) return inFlight;

    const p = this.open(accountId)
      .then(made => {
        this.hosts.set(accountId, {account: made, lastUsedAt: this.now()});

        return made;
      })
      .finally(() => {
        this.opening.delete(accountId);
      });

    this.opening.set(accountId, p);

    return p;
  }

  private async open(accountId: string): Promise<AccountHost> {
    const dataDir = join(this.config.dataDir, 'accounts', accountId);
    mkdirSync(dataDir, {recursive: true, mode: 0o700});

    const blobs = this.options.blobs
      ? new PrefixedBlobStore(this.options.blobs, `accounts/${accountId}`)
      : undefined;

    if (blobs) {
      await hydrateDataDirFromBlobs(blobs, dataDir);
    }

    const sql = new ServerSql(
      this.config.databaseUrl!,
      accountSchema(accountId),
    );

    await migrate(sql);
    const storage = pgStorage(sql, {
      workspace: records => new BindingBackend(records, hostId(dataDir)),
    });

    const host = await createHost({
      env: serverEnv(
        {dataDir, secretKey: this.config.secretKey},
        this.options.cloudProvider ??
          (this.config.sandbox === 'local'
            ? localBoxes(join(dataDir, 'machines'))
            : undefined),
        this.options.mcpOAuthCallback,
      ),
      loadCatalog: this.options.loadCatalog,
      storage,
    });

    return {
      host,
      dispatcher: host.dispatcher(() => noAppHandlers),
      preview: previewHandler(
        id => threadAttachmentsDir(dataDir, id),
        undefined,
        undefined,
        () => stagedDir(dataDir),
      ),
      storage,
      dataDir,
      blobs,
    };
  }

  /**
   * Evicts account hosts that have no connected event-stream subscribers and haven't been used for `idleMs`.
   * Flushes any local blobs to `BlobStore` before disposing so nothing is lost on stateless containers.
   */
  async evictIdle(): Promise<string[]> {
    if (this.idleMs <= 0) return [];
    const cutoff = this.now() - this.idleMs;
    const evicted: string[] = [];

    for (const [accountId, entry] of this.hosts.entries()) {
      if (entry.lastUsedAt > cutoff) continue;

      if (entry.account.host.events.listenerCount > 0) {
        entry.lastUsedAt = this.now();
        continue;
      }

      this.hosts.delete(accountId);
      evicted.push(accountId);
      await this.disposeEntry(entry.account);
    }

    return evicted;
  }

  private async disposeEntry(account: AccountHost): Promise<void> {
    try {
      if (account.blobs) {
        await flushDataDirToBlobs(account.blobs, account.dataDir).catch(err => {
          console.error('Failed to flush account blobs before dispose:', err);
        });
      }
    } finally {
      await account.host.dispose();
    }
  }

  /** Exports an account's storage snapshot (with `auth.json` decrypted for transfer over the authenticated channel). */
  async exportSnapshot(accountId: string): Promise<StorageSnapshot> {
    const account = await this.get(accountId);
    const cipher = new KeyCipher(this.config.secretKey);

    return exportStorageSnapshot(account.storage, cipher, account.dataDir);
  }

  /**
   * Merges a desktop snapshot into the account's storage (adding missing projects/threads/settings and newer local
   * edits without clobbering newer account rows), restores any bundled blobs, then reloads the account's running host
   * so connected clients see the new data.
   */
  async importSnapshot(
    accountId: string,
    snapshot: StorageSnapshot,
  ): Promise<SnapshotImportCount> {
    const account = await this.get(accountId);
    const cipher = new KeyCipher(this.config.secretKey);
    const count = await importStorageSnapshot(
      account.storage,
      snapshot,
      'merge',
      cipher,
      account.dataDir,
    );

    if (account.blobs && count.blobs > 0) {
      await flushDataDirToBlobs(account.blobs, account.dataDir).catch(err => {
        console.error('Failed to flush imported blobs to BlobStore:', err);
      });
    }

    // Tear down the cached host so the next request reopens with fresh in-memory stores & settings.
    if (this.hosts.get(accountId)?.account === account) {
      this.hosts.delete(accountId);
      await this.disposeEntry(account);
    }

    return count;
  }

  async close(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }

    const pending = [...this.opening.values()];
    if (pending.length) await Promise.allSettled(pending);
    const all = [...this.hosts.values()].map(e => e.account);
    this.hosts.clear();
    await Promise.all(all.map(account => this.disposeEntry(account)));
  }
}
