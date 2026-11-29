import {execFile} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import {hostname} from 'node:os';
import {dirname, join} from 'node:path';
import {gzipSync} from 'node:zlib';

import {
  buildSyncManifest,
  diffSyncManifests,
  EAGER_BLOB_PREFIXES,
  exportSyncMeta,
  importSyncMeta,
  importSyncThreadBatch,
  openStorage,
  plainCipher,
  readSyncBlob,
  SYNC_BLOB_BATCH_BYTES,
  SYNC_SMALL_BLOB_BYTES,
  SYNC_THREAD_BATCH_BYTES,
  type SyncBlobBatch,
  type SyncManifest,
  type SyncMeta,
  writeSyncBlob,
} from '@n8n-loop/host';
import type {
  AccountStatus,
  AccountSyncProgress,
  GhTokenSyncResult,
} from '@n8n-loop/protocol/host-api/types';
import {
  API_VERSION_HEADER,
  HOST_API_VERSION,
} from '@n8n-loop/protocol/host-api/wire';
import {safeStorage, shell} from 'electron';

import {serverFlag} from './server-flag';

export interface StoredAccountSession {
  serverUrl: string;
  token: string;
  email: string;
  name?: string;
  accountId: string;
  sessionId: string;
  /** SHA-256 hex of the last `gh auth token` uploaded, so we only push when it changes. */
  ghTokenHash?: string;
}

interface StoredAccountFile {
  serverUrl: string;
  /** Whether to automatically sync local and cloud data on sign-in and sign-out. */
  autoSync?: boolean;
  /** Base64 safeStorage-encrypted JSON of `StoredAccountSession`, or plain JSON when safeStorage is unavailable. */
  encrypted?: string;
  plain?: StoredAccountSession;
}

const DEFAULT_SERVER_URL =
  process.env.N8N_LOOP_ACCOUNT_SERVER ??
  'https://n8n-loop-804240560056.europe-west1.run.app';

const ACCOUNT_FILE = 'account-session.json';
const PENDING_SYNC_FILE = 'pending-cloud-sync.json';
const SIGN_IN_TIMEOUT_MS = 3 * 60 * 1000;
/** Number of most recent threads synced before switching the app to signed-in mode (~5–10s). */
const PRIORITY_THREAD_COUNT = 25;
/** Concurrent thread batch uploads (`POST /api/sync/threads`) — matches the server's 3-slot semaphore. */
const THREAD_BATCH_CONCURRENCY = 3;
/** Concurrent small-blob batch uploads (`POST /api/sync/blobs-batch`). */
const SMALL_BLOB_BATCH_CONCURRENCY = 2;
/** Concurrent large-blob uploads (`PUT /api/sync/blob`). */
const LARGE_BLOB_CONCURRENCY = 4;

interface PendingBackgroundSync {
  version: 1;
  accountId: string;
  serverUrl: string;
  threadIds: string[];
  blobKeys: string[];
  totalThreads: number;
  alreadySyncedThreads: number;
  blobSizes: Record<string, number>;
}

function base64url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Retries transient network/5xx errors with exponential backoff (up to 3 attempts). */
async function withRetry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  signal?: AbortSignal,
): Promise<T> {
  let lastErr: unknown;

  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || i + 1 >= attempts) break;

      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 400 * 2 ** i);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          {once: true},
        );
      });
    }
  }

  throw lastErr;
}

/** Runs `worker` across `items` with at most `limit` concurrent promises. */
async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;

  const workers = Array.from(
    {length: Math.min(limit, items.length)},
    async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx]!);
      }
    },
  );

  await Promise.all(workers);
}

function readGhToken(): Promise<string | null> {
  return new Promise(resolve => {
    execFile('gh', ['auth', 'token'], {timeout: 5_000}, (err, stdout) => {
      if (err) {
        resolve(null);

        return;
      }

      const token = stdout.trim();
      resolve(token || null);
    });
  });
}

function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Enter a server URL.');
  const parsed = new URL(trimmed);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must start with http:// or https://.');
  }

  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

/**
 * Manages the optional cloud account on desktop: stores the session token in OS keychain (`safeStorage`), drives
 * loopback PKCE sign-in in the system browser, uploads local storage on sign-in, copies account storage down to local
 * PGlite on sign-out, and keeps the user's `gh auth token` synced to the account.
 *
 * When signed out (the default for all existing users), nothing here runs except reading the absent file.
 */
export class AccountManager {
  private session: StoredAccountSession | null = null;
  private serverUrl: string = DEFAULT_SERVER_URL;
  private autoSync = false;
  private busy: AccountStatus['busy'] | undefined;
  private syncProgress: AccountSyncProgress | undefined;
  private error: string | undefined;
  private activeSignIn: {cancel: () => void} | undefined;
  private authSyncAbort: AbortController | null = null;
  private bgSyncAbort: AbortController | null = null;
  private bgSyncPromise: Promise<void> | null = null;
  private bgSyncRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private bgSyncRetryCount = 0;
  private blobBatchSupported = true;

  private readonly dataDir: () => string;
  private readonly onChanged: (status: AccountStatus) => void;

  constructor(
    dataDir: () => string,
    onChanged: (status: AccountStatus) => void,
  ) {
    this.dataDir = dataDir;
    this.onChanged = onChanged;
    this.load();
  }

  private filePath(): string {
    return join(this.dataDir(), ACCOUNT_FILE);
  }

  /** Current session if signed in; null when signed out. */
  get current(): StoredAccountSession | null {
    return this.session;
  }

  status(): AccountStatus {
    return {
      signedIn: Boolean(this.session),
      serverUrl: this.serverUrl,
      autoSync: this.autoSync,
      ...(this.session && {
        account: {
          id: this.session.accountId,
          email: this.session.email,
          name: this.session.name ?? this.session.email,
        },
      }),
      ...(this.busy && {busy: this.busy}),
      ...(this.syncProgress && {syncProgress: this.syncProgress}),
      ...(this.error && {error: this.error}),
    };
  }

  private setSyncProgress(progress: AccountSyncProgress | undefined): void {
    this.syncProgress = progress;
    this.emit();
  }

  private emit(): void {
    this.onChanged(this.status());
  }

  private load(): void {
    const file = this.filePath();
    if (!existsSync(file)) return;

    try {
      const parsed = JSON.parse(
        readFileSync(file, 'utf8'),
      ) as StoredAccountFile;

      if (parsed.serverUrl) this.serverUrl = parsed.serverUrl;
      if (typeof parsed.autoSync === 'boolean') this.autoSync = parsed.autoSync;

      if (parsed.encrypted && safeStorage.isEncryptionAvailable()) {
        const json = safeStorage.decryptString(
          Buffer.from(parsed.encrypted, 'base64'),
        );

        this.session = JSON.parse(json) as StoredAccountSession;
      } else if (parsed.plain) {
        this.session = parsed.plain;
      }

      if (this.session) {
        this.serverUrl = this.session.serverUrl;
      }
    } catch {
      this.session = null;
    }
  }

  private save(): void {
    const file = this.filePath();
    mkdirSync(dirname(file), {recursive: true});

    if (!this.session) {
      if (this.serverUrl === DEFAULT_SERVER_URL && !this.autoSync) {
        rmSync(file, {force: true});
      } else {
        const body: StoredAccountFile = {
          serverUrl: this.serverUrl,
          ...(this.autoSync && {autoSync: true}),
        };

        writeFileSync(file, JSON.stringify(body, null, 2), {mode: 0o600});
      }

      return;
    }

    const body: StoredAccountFile = {
      serverUrl: this.serverUrl,
      ...(this.autoSync && {autoSync: true}),
    };

    if (safeStorage.isEncryptionAvailable()) {
      body.encrypted = safeStorage
        .encryptString(JSON.stringify(this.session))
        .toString('base64');
    } else {
      body.plain = this.session;
    }

    writeFileSync(file, JSON.stringify(body, null, 2), {mode: 0o600});
  }

  private pendingSyncPath(): string {
    return join(this.dataDir(), PENDING_SYNC_FILE);
  }

  private readPendingSync(): PendingBackgroundSync | null {
    const file = this.pendingSyncPath();
    if (!existsSync(file)) return null;

    try {
      const parsed = JSON.parse(
        readFileSync(file, 'utf8'),
      ) as PendingBackgroundSync;

      if (
        !parsed ||
        parsed.version !== 1 ||
        !parsed.accountId ||
        !Array.isArray(parsed.threadIds) ||
        !Array.isArray(parsed.blobKeys)
      ) {
        return null;
      }

      return parsed;
    } catch {
      return null;
    }
  }

  private writePendingSync(state: PendingBackgroundSync): void {
    if (state.threadIds.length === 0 && state.blobKeys.length === 0) {
      this.clearPendingSync();

      return;
    }

    const file = this.pendingSyncPath();
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, JSON.stringify(state), {mode: 0o600});
  }

  private clearPendingSync(): void {
    rmSync(this.pendingSyncPath(), {force: true});
  }

  /** Resumes any unfinished background upload from an earlier fast sign-in (safe to call on startup). */
  resumeBackgroundSyncIfNeeded(): void {
    if (!this.session) return;
    const pending = this.readPendingSync();
    if (!pending) return;

    if (pending.accountId !== this.session.accountId) {
      this.clearPendingSync();

      return;
    }

    void this.runBackgroundSync(this.session);
  }

  private clearBgSyncRetry(): void {
    if (this.bgSyncRetryTimer) {
      clearTimeout(this.bgSyncRetryTimer);
      this.bgSyncRetryTimer = null;
    }
  }

  /** Cleanly stops an in-flight background upload (called on sign-out and app quit). */
  async stopBackgroundSync(): Promise<void> {
    this.clearBgSyncRetry();
    this.bgSyncRetryCount = 0;

    if (this.bgSyncAbort) {
      this.bgSyncAbort.abort();
      this.bgSyncAbort = null;
    }

    if (this.bgSyncPromise) {
      await this.bgSyncPromise.catch(() => {});
    }
  }

  setServerUrl(raw: string): AccountStatus {
    this.serverUrl = normalizeServerUrl(raw);
    this.save();
    this.emit();

    return this.status();
  }

  setAutoSync(enabled: boolean): AccountStatus {
    this.autoSync = Boolean(enabled);
    this.save();
    this.emit();

    return this.status();
  }

  /** Starts an explicit background upload of local data into the signed-in cloud account. */
  startSyncUpload(): AccountStatus {
    const active = this.session;

    if (!active) {
      throw new Error('Sign in before syncing local data to the cloud.');
    }

    if (this.busy || this.bgSyncAbort) {
      return this.status();
    }

    this.error = undefined;
    void this.runManualUpload(active);

    return this.status();
  }

  /** Starts an explicit background download of cloud account data into local storage. */
  startSyncDownload(): AccountStatus {
    const active = this.session;

    if (!active) {
      throw new Error(
        'Sign in before downloading cloud data to this computer.',
      );
    }

    if (this.busy || this.bgSyncAbort) {
      return this.status();
    }

    this.error = undefined;
    void this.runManualDownload(active);

    return this.status();
  }

  /** Skips an active sign-in/sign-out sync or cancels an in-flight background sync. */
  cancelSync(): AccountStatus {
    if (this.authSyncAbort) {
      this.authSyncAbort.abort();
      this.syncProgress = undefined;
      this.emit();

      return this.status();
    }

    this.clearBgSyncRetry();
    this.bgSyncRetryCount = 0;

    if (this.bgSyncAbort) {
      this.bgSyncAbort.abort();
      this.bgSyncAbort = null;
      this.clearPendingSync();
      this.syncProgress = undefined;
      this.emit();
    }

    return this.status();
  }

  /**
   * Starts a loopback PKCE sign-in in the system browser against `serverUrl`, exchanges the code for a session token,
   * uploads the user's local PGlite storage into the account (merge mode, never clobbering existing account data),
   * syncs `gh auth token`, and calls `onSignedIn` so main can switch the window to the cloud host.
   */
  async signIn(
    requestedServerUrl: string | undefined,
    hooks: {
      /** Pause/close the local host before reading local storage so there is no concurrent writer. */
      beforeExportLocal: () => Promise<void>;
      /** Restart the local host if upload fails after `beforeExportLocal` stopped it. */
      rollbackLocal?: () => Promise<void>;
      /** Switch the app to the newly signed-in account. */
      onSignedIn: (session: StoredAccountSession) => Promise<void>;
    },
  ): Promise<AccountStatus> {
    this.activeSignIn?.cancel();

    if (requestedServerUrl?.trim()) {
      this.serverUrl = normalizeServerUrl(requestedServerUrl);
    }

    const base = this.serverUrl;
    const verifier = base64url(randomBytes(32));
    const challenge = base64url(createHash('sha256').update(verifier).digest());

    this.busy = 'signing-in';
    this.error = undefined;
    this.emit();

    try {
      const code = await this.runLoopbackAuth(base, challenge);

      const res = await fetch(`${base}/auth/token`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({code, verifier}),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(
          `Sign-in failed (${res.status})${text ? `: ${text}` : ''}.`,
        );
      }

      const payload = (await res.json()) as {
        token: string;
        account: {id: string; email: string; name?: string};
        session: {id: string};
      };

      const nextSession: StoredAccountSession = {
        serverUrl: base,
        token: payload.token,
        email: payload.account.email,
        ...(payload.account.name && {name: payload.account.name}),
        accountId: payload.account.id,
        sessionId: payload.session.id,
      };

      let stoppedLocal = false;
      let hasPendingBackground = false;

      if (this.autoSync) {
        this.busy = 'uploading';
        this.error = undefined;
        this.emit();

        const controller = new AbortController();
        this.authSyncAbort = controller;

        try {
          await hooks.beforeExportLocal();
          stoppedLocal = true;
          hasPendingBackground = await this.uploadLocalToAccount(
            nextSession,
            controller.signal,
          );
        } catch (uploadErr) {
          if (controller.signal.aborted) {
            this.clearPendingSync();
            hasPendingBackground = false;
          } else {
            if (stoppedLocal) {
              await hooks.rollbackLocal?.().catch(() => {});
            }

            throw uploadErr;
          }
        } finally {
          if (this.authSyncAbort === controller) this.authSyncAbort = null;
        }
      } else {
        this.clearPendingSync();
        await hooks.beforeExportLocal();
        stoppedLocal = true;
      }

      this.session = nextSession;
      this.busy = undefined;
      this.syncProgress = undefined;
      this.error = undefined;
      this.save();

      // Best-effort sync of local `gh auth token` into the account so cloud sandboxes can clone immediately.
      await this.syncGhToken().catch(() => {});

      try {
        await hooks.onSignedIn(nextSession);
      } catch (err) {
        this.session = null;
        this.save();

        if (stoppedLocal) {
          await hooks.rollbackLocal?.().catch(() => {});
        }

        throw err;
      }

      this.emit();

      if (hasPendingBackground) {
        void this.runBackgroundSync(nextSession);
      }

      return this.status();
    } catch (err) {
      this.busy = undefined;
      this.syncProgress = undefined;
      this.error = err instanceof Error ? err.message : String(err);
      this.emit();
      throw err;
    }
  }

  /**
   * Signs out of the cloud account: copies the account's storage snapshot down into the local PGlite database
   * (so the user keeps all threads, projects, settings, and keys locally), revokes the session on the server,
   * clears the stored token, and calls `onSignedOut` so main boots the local host again.
   */
  async signOut(hooks: {
    onSignedOut: () => Promise<void>;
  }): Promise<AccountStatus> {
    const active = this.session;

    if (!active) {
      this.busy = undefined;
      this.error = undefined;
      this.emit();

      return this.status();
    }

    // Stop any background upload before copying down cloud state so local PGlite has no concurrent reader.
    await this.stopBackgroundSync();
    this.clearPendingSync();

    this.busy = 'signing-out';
    this.error = undefined;
    this.emit();

    if (this.autoSync) {
      const controller = new AbortController();
      this.authSyncAbort = controller;

      this.setSyncProgress({
        direction: 'download',
        stage: 'preparing',
        label: 'Checking cloud data to copy down…',
        done: 0,
        total: 0,
        bytesDone: 0,
        bytesTotal: 0,
      });

      try {
        await this.assertNoRunningCloudTurn(active, controller.signal);

        if (!controller.signal.aborted) {
          await this.copyAccountToLocal(active, controller.signal);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          this.busy = undefined;
          this.syncProgress = undefined;
          this.error =
            err instanceof Error
              ? err.message
              : `Couldn't copy account data down: ${String(err)}`;

          this.emit();
          throw err;
        }
      } finally {
        if (this.authSyncAbort === controller) this.authSyncAbort = null;
      }
    }

    // Revoke on the server (best effort — even if unreachable, proceed to sign out locally).
    await fetch(`${active.serverUrl}/api/sign-out`, {
      method: 'POST',
      headers: {authorization: `Bearer ${active.token}`},
    }).catch(() => {});

    this.session = null;
    this.busy = undefined;
    this.syncProgress = undefined;
    this.error = undefined;
    this.save();

    await hooks.onSignedOut();
    this.emit();

    return this.status();
  }

  /**
   * Reads `gh auth token` from the local machine and uploads it to the signed-in account's `updateSettings({gitToken})`
   * when it has changed (or when `force` is true).
   */
  async syncGhToken(force = false): Promise<GhTokenSyncResult> {
    const active = this.session;
    if (!active) return {status: 'missing'};

    const token = await readGhToken();

    if (!token) {
      return {status: 'missing'};
    }

    const hash = sha256Hex(token);

    if (!force && active.ghTokenHash === hash) {
      return {status: 'unchanged'};
    }

    const res = await fetch(`${active.serverUrl}/api/call`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${active.token}`,
        [API_VERSION_HEADER]: String(HOST_API_VERSION),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'updateSettings',
        args: [{gitToken: token}],
      }),
    });

    if (!res.ok) {
      throw new Error(`Couldn't upload GitHub token (${res.status}).`);
    }

    active.ghTokenHash = hash;
    this.save();

    return {status: 'synced'};
  }

  /** Checks whether any cloud thread is currently mid-turn so sign-out doesn't copy a half-finished turn. */
  private async assertNoRunningCloudTurn(
    session: StoredAccountSession,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      const res = await fetch(`${session.serverUrl}/api/call`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${session.token}`,
          [API_VERSION_HEADER]: String(HOST_API_VERSION),
          'content-type': 'application/json',
        },
        body: JSON.stringify({name: 'getWorkspace', args: []}),
        signal,
      });

      if (!res.ok) return;

      const ws = (await res.json()) as {
        threads?: {id: string; title?: string; busy?: boolean}[];
      };

      const running = (ws.threads ?? []).filter(t => t.busy);

      if (running.length > 0) {
        throw new Error(
          `Stop the running thread (${running[0]!.title || running[0]!.id}) before signing out so no work is lost.`,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Stop the running')) {
        throw err;
      }
      // Best-effort check: if workspace lookup fails, let copyAccountToLocal surface any server error.
    }
  }

  /**
   * Fast foreground sign-in sync (~5–10s):
   * 1. Diff local vs remote `/api/sync/manifest` so retries skip already-synced threads & blobs.
   * 2. Upload tiny eager config blobs (`themes/`, `skills/`, `bots/`).
   * 3. Upload the 25 most recent threads in parallel ~2 MiB gzipped batches.
   * 4. Commit workspace metadata (`POST /api/sync/meta`) so the app can switch to signed-in immediately.
   * 5. Persist any remaining older threads & attachments/previews to `pending-cloud-sync.json` for silent,
   *    resumable background upload.
   *
   * Returns `true` when there is background work queued to run after `onSignedIn`.
   */
  private async uploadLocalToAccount(
    session: StoredAccountSession,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (signal?.aborted) return false;

    const dir = this.dataDir();
    const opened = await openStorage(dir, serverFlag(dir));

    try {
      if (signal?.aborted) return false;

      this.setSyncProgress({
        direction: 'upload',
        stage: 'preparing',
        label: 'Checking what needs to sync…',
        done: 0,
        total: 0,
        bytesDone: 0,
        bytesTotal: 0,
      });

      const [localManifest, remoteManifest] = await Promise.all([
        buildSyncManifest(opened.storage, {dataDir: dir}),
        this.fetchJson<SyncManifest>(session, '/api/sync/manifest', signal),
      ]);

      if (signal?.aborted) return false;

      const diff = diffSyncManifests(localManifest, remoteManifest, 'merge');
      const totalThreads = Object.keys(localManifest.threads).length;

      // Sort missing/newer threads newest-first so the user's active & recent conversations land first.
      const sortedThreadIds = [...diff.threadIds].sort((a, b) => {
        const ua = localManifest.threads[a]?.updatedAt ?? 0;
        const ub = localManifest.threads[b]?.updatedAt ?? 0;

        return ub - ua;
      });

      const priorityThreadIds = sortedThreadIds.slice(0, PRIORITY_THREAD_COUNT);
      const backgroundThreadIds = sortedThreadIds.slice(PRIORITY_THREAD_COUNT);

      const eagerPrefixes = EAGER_BLOB_PREFIXES.map(p => `${p}/`);
      const eagerBlobKeys: string[] = [];
      const backgroundBlobKeys: string[] = [];
      const blobSizes: Record<string, number> = {};

      for (const key of diff.blobKeys) {
        blobSizes[key] = localManifest.blobs[key]?.size ?? 0;

        if (eagerPrefixes.some(p => key.startsWith(p))) {
          eagerBlobKeys.push(key);
        } else {
          backgroundBlobKeys.push(key);
        }
      }

      // Step 1: upload small eager config blobs (themes, skills, bots).
      if (eagerBlobKeys.length > 0) {
        const eagerBytes = eagerBlobKeys.reduce(
          (sum, k) => sum + (blobSizes[k] ?? 0),
          0,
        );

        let eagerDone = 0;
        let eagerBytesDone = 0;

        this.setSyncProgress({
          direction: 'upload',
          stage: 'blobs',
          label: `Syncing workspace assets (0 / ${eagerBlobKeys.length})…`,
          done: 0,
          total: eagerBlobKeys.length,
          bytesDone: 0,
          bytesTotal: eagerBytes,
          alreadySynced: diff.alreadySyncedThreads,
        });

        await this.uploadBlobsBatched(
          session,
          dir,
          eagerBlobKeys,
          blobSizes,
          signal,
          (count, bytes) => {
            eagerDone += count;
            eagerBytesDone += bytes;
            this.setSyncProgress({
              direction: 'upload',
              stage: 'blobs',
              label: `Syncing workspace assets (${eagerDone} / ${eagerBlobKeys.length})…`,
              done: eagerDone,
              total: eagerBlobKeys.length,
              bytesDone: eagerBytesDone,
              bytesTotal: eagerBytes,
              alreadySynced: diff.alreadySyncedThreads,
            });
          },
        );
      }

      // Step 2: upload the 25 most recent threads in parallel ~2 MiB gzipped batches.
      if (priorityThreadIds.length > 0 && !signal?.aborted) {
        let priorityDone = 0;

        this.setSyncProgress({
          direction: 'upload',
          stage: 'threads',
          label: `Syncing recent threads (0 / ${priorityThreadIds.length})…`,
          done: 0,
          total: priorityThreadIds.length,
          bytesDone: 0,
          bytesTotal: 0,
          alreadySynced: diff.alreadySyncedThreads,
        });

        await this.uploadThreadIdsInParallel(
          session,
          opened.storage.threadLog,
          priorityThreadIds,
          signal,
          sentIds => {
            priorityDone += sentIds.length;
            this.setSyncProgress({
              direction: 'upload',
              stage: 'threads',
              label: `Syncing recent threads (${priorityDone} / ${priorityThreadIds.length})…`,
              done: priorityDone,
              total: priorityThreadIds.length,
              bytesDone: 0,
              bytesTotal: 0,
              alreadySynced: diff.alreadySyncedThreads,
            });
          },
        );
      }

      if (signal?.aborted) return false;

      // Step 3: commit workspace metadata so the user can enter signed-in mode immediately.
      this.setSyncProgress({
        direction: 'upload',
        stage: 'meta',
        label: 'Finishing upload…',
        done: 1,
        total: 1,
        bytesDone: 0,
        bytesTotal: 0,
        alreadySynced: diff.alreadySyncedThreads,
      });

      const meta = await exportSyncMeta(opened.storage, plainCipher);
      await withRetry(
        () =>
          this.postGzipJson(
            session,
            '/api/sync/meta',
            {...meta, mode: 'merge'},
            signal,
          ),
        3,
        signal,
      );

      // Step 4: persist remaining older threads & blobs for silent background sync.
      if (signal?.aborted) return false;

      const hasPending =
        backgroundThreadIds.length > 0 || backgroundBlobKeys.length > 0;

      if (hasPending) {
        const bgSizes: Record<string, number> = {};
        for (const k of backgroundBlobKeys) bgSizes[k] = blobSizes[k] ?? 0;

        this.writePendingSync({
          version: 1,
          accountId: session.accountId,
          serverUrl: session.serverUrl,
          threadIds: backgroundThreadIds,
          blobKeys: backgroundBlobKeys,
          totalThreads,
          alreadySyncedThreads:
            diff.alreadySyncedThreads + priorityThreadIds.length,
          blobSizes: bgSizes,
        });
      } else {
        this.clearPendingSync();
      }

      return hasPending;
    } finally {
      await opened.storage.close?.();
    }
  }

  /** Runs a manual background upload of all local data into the cloud account. */
  private runManualUpload(session: StoredAccountSession): Promise<void> {
    if (this.bgSyncAbort && this.bgSyncPromise) return this.bgSyncPromise;
    this.clearBgSyncRetry();

    const prev = this.bgSyncPromise;
    const controller = new AbortController();
    this.bgSyncAbort = controller;

    this.setSyncProgress({
      direction: 'upload',
      stage: 'preparing',
      label: 'Checking what needs to sync…',
      done: 0,
      total: 0,
      bytesDone: 0,
      bytesTotal: 0,
    });

    let task: Promise<void> | null = null;
    task = (async () => {
      let hasPending = false;

      try {
        if (prev) await prev.catch(() => {});
        if (controller.signal.aborted) return;

        hasPending = await this.uploadLocalToAccount(
          session,
          controller.signal,
        );

        if (!controller.signal.aborted && !hasPending) {
          this.setSyncProgress(undefined);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          this.error =
            err instanceof Error
              ? err.message
              : `Couldn't upload local data: ${String(err)}`;

          this.setSyncProgress(undefined);
        }
      } finally {
        if (this.bgSyncAbort === controller) this.bgSyncAbort = null;
        if (this.bgSyncPromise === task) this.bgSyncPromise = null;
      }

      if (hasPending && !controller.signal.aborted) {
        await this.runBackgroundSync(session);
      }
    })();

    this.bgSyncPromise = task;

    return task;
  }

  /** Runs a manual background download of cloud account data into local storage. */
  private runManualDownload(session: StoredAccountSession): Promise<void> {
    if (this.bgSyncAbort && this.bgSyncPromise) return this.bgSyncPromise;
    this.clearBgSyncRetry();

    const prev = this.bgSyncPromise;
    const controller = new AbortController();
    this.bgSyncAbort = controller;

    this.setSyncProgress({
      direction: 'download',
      stage: 'preparing',
      label: 'Checking cloud data to copy down…',
      done: 0,
      total: 0,
      bytesDone: 0,
      bytesTotal: 0,
    });

    let task: Promise<void> | null = null;
    task = (async () => {
      try {
        if (prev) await prev.catch(() => {});
        if (controller.signal.aborted) return;

        await this.copyAccountToLocal(session, controller.signal);

        if (!controller.signal.aborted) {
          this.setSyncProgress(undefined);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          this.error =
            err instanceof Error
              ? err.message
              : `Couldn't download cloud data: ${String(err)}`;

          this.setSyncProgress(undefined);
        }
      } finally {
        if (this.bgSyncAbort === controller) this.bgSyncAbort = null;
        if (this.bgSyncPromise === task) this.bgSyncPromise = null;
      }
    })();

    this.bgSyncPromise = task;

    return task;
  }

  /**
   * Streams any remaining older threads and blobs silently in the background after sign-in,
   * checkpointing `pending-cloud-sync.json` after each batch so restarts resume seamlessly.
   */
  private runBackgroundSync(session: StoredAccountSession): Promise<void> {
    if (this.bgSyncPromise) return this.bgSyncPromise;
    this.clearBgSyncRetry();

    const controller = new AbortController();
    this.bgSyncAbort = controller;

    let task: Promise<void> | null = null;
    task = (async () => {
      const pending = this.readPendingSync();
      if (!pending || pending.accountId !== session.accountId) return;

      const dir = this.dataDir();
      const opened = await openStorage(dir, serverFlag(dir));

      try {
        const remainingThreads = new Set(pending.threadIds);
        const remainingBlobs = new Set(pending.blobKeys);
        let syncedThreads = pending.alreadySyncedThreads;

        const saveCheckpoint = () => {
          const nextSizes: Record<string, number> = {};

          for (const k of remainingBlobs) {
            nextSizes[k] = pending.blobSizes[k] ?? 0;
          }

          this.writePendingSync({
            ...pending,
            threadIds: [...remainingThreads],
            blobKeys: [...remainingBlobs],
            alreadySyncedThreads: syncedThreads,
            blobSizes: nextSizes,
          });
        };

        // Phase A: older threads in parallel batches.
        if (remainingThreads.size > 0 && !controller.signal.aborted) {
          const initialThreadCount = remainingThreads.size;
          let threadsDone = 0;

          this.setSyncProgress({
            direction: 'upload',
            stage: 'threads',
            label: `Syncing older threads (${syncedThreads} / ${pending.totalThreads})…`,
            done: 0,
            total: initialThreadCount,
            bytesDone: 0,
            bytesTotal: 0,
          });

          await this.uploadThreadIdsInParallel(
            session,
            opened.storage.threadLog,
            [...remainingThreads],
            controller.signal,
            sentIds => {
              for (const id of sentIds) remainingThreads.delete(id);
              threadsDone += sentIds.length;
              syncedThreads += sentIds.length;
              saveCheckpoint();

              this.setSyncProgress({
                direction: 'upload',
                stage: 'threads',
                label: `Syncing older threads (${syncedThreads} / ${pending.totalThreads})…`,
                done: threadsDone,
                total: initialThreadCount,
                bytesDone: 0,
                bytesTotal: 0,
              });
            },
          );
        }

        // Phase B: attachments & previews (batched small files + concurrent large files).
        if (remainingBlobs.size > 0 && !controller.signal.aborted) {
          const initialBlobList = [...remainingBlobs];
          const bytesTotal = initialBlobList.reduce(
            (sum, k) => sum + (pending.blobSizes[k] ?? 0),
            0,
          );

          let blobsDone = 0;
          let bytesDone = 0;

          this.setSyncProgress({
            direction: 'upload',
            stage: 'blobs',
            label: `Syncing files in background (0 / ${initialBlobList.length})…`,
            done: 0,
            total: initialBlobList.length,
            bytesDone: 0,
            bytesTotal,
          });

          await this.uploadBlobsBatched(
            session,
            dir,
            initialBlobList,
            pending.blobSizes,
            controller.signal,
            (count, bytes, uploadedKeys) => {
              for (const k of uploadedKeys) remainingBlobs.delete(k);
              blobsDone += count;
              bytesDone += bytes;
              saveCheckpoint();

              this.setSyncProgress({
                direction: 'upload',
                stage: 'blobs',
                label: `Syncing files in background (${blobsDone} / ${initialBlobList.length})…`,
                done: blobsDone,
                total: initialBlobList.length,
                bytesDone,
                bytesTotal,
              });
            },
          );
        }

        if (!controller.signal.aborted) {
          this.bgSyncRetryCount = 0;
          this.clearPendingSync();
          this.setSyncProgress(undefined);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          const msg = err instanceof Error ? err.message : String(err);
          this.setSyncProgress(undefined);

          if (
            this.bgSyncRetryCount < 3 &&
            this.session?.accountId === session.accountId
          ) {
            const delayMs = 15_000 * 2 ** this.bgSyncRetryCount;
            this.bgSyncRetryCount += 1;
            console.warn(
              `Background cloud sync paused (${msg}); retrying in ${delayMs / 1000}s.`,
            );

            this.clearBgSyncRetry();
            this.bgSyncRetryTimer = setTimeout(() => {
              this.bgSyncRetryTimer = null;

              if (this.session?.accountId === session.accountId) {
                void this.runBackgroundSync(this.session);
              }
            }, delayMs);

            this.bgSyncRetryTimer.unref?.();
          } else {
            console.warn(
              `Background cloud sync paused (will resume on next launch): ${msg}`,
            );
          }
        }
      } finally {
        await opened.storage.close?.();
        if (this.bgSyncAbort === controller) this.bgSyncAbort = null;
        if (this.bgSyncPromise === task) this.bgSyncPromise = null;
      }
    })();

    this.bgSyncPromise = task;

    return task;
  }

  /** Reads `threadIds` into ~2 MiB batches and uploads up to `THREAD_BATCH_CONCURRENCY` batches in parallel. */
  private async uploadThreadIdsInParallel(
    session: StoredAccountSession,
    threadLog: {read(id: string): Promise<unknown>},
    threadIds: readonly string[],
    signal: AbortSignal | undefined,
    onBatchDone: (sentIds: string[]) => void,
  ): Promise<void> {
    interface ThreadChunk {
      ids: string[];
      threads: Record<string, unknown>;
    }

    const inFlight = new Set<Promise<void>>();

    const enqueue = async (chunk: ThreadChunk) => {
      const p = (async () => {
        if (signal?.aborted) return;

        await withRetry(
          () =>
            this.postGzipJson(
              session,
              '/api/sync/threads',
              {
                version: 1 as const,
                mode: 'merge' as const,
                threads: chunk.threads,
              },
              signal,
            ),
          3,
          signal,
        );

        if (!signal?.aborted) onBatchDone(chunk.ids);
      })();

      inFlight.add(p);
      void p.finally(() => inFlight.delete(p));

      if (inFlight.size >= THREAD_BATCH_CONCURRENCY) {
        await Promise.race(inFlight);
      }
    };

    let currentIds: string[] = [];
    let currentThreads: Record<string, unknown> = {};
    let currentBytes = 0;

    try {
      for (const id of threadIds) {
        if (signal?.aborted) break;
        const data = await threadLog.read(id);
        const est = Buffer.byteLength(JSON.stringify(data), 'utf8');

        if (
          currentIds.length > 0 &&
          currentBytes + est > SYNC_THREAD_BATCH_BYTES
        ) {
          await enqueue({ids: currentIds, threads: currentThreads});
          currentIds = [];
          currentThreads = {};
          currentBytes = 0;
        }

        currentIds.push(id);
        currentThreads[id] = data;
        currentBytes += est;

        if (currentBytes >= SYNC_THREAD_BATCH_BYTES) {
          await enqueue({ids: currentIds, threads: currentThreads});
          currentIds = [];
          currentThreads = {};
          currentBytes = 0;
        }
      }

      if (currentIds.length > 0 && !signal?.aborted) {
        await enqueue({ids: currentIds, threads: currentThreads});
      }

      await Promise.all(inFlight);
    } finally {
      await Promise.allSettled(inFlight);
    }
  }

  /**
   * Uploads blobs efficiently: packs small files (<256 KiB) into ~2 MiB gzipped batches (`POST /api/sync/blobs-batch`,
   * with automatic fallback to `PUT /api/sync/blob` on older servers) and streams large files individually in parallel.
   */
  private async uploadBlobsBatched(
    session: StoredAccountSession,
    dir: string,
    keys: readonly string[],
    sizes: Record<string, number>,
    signal: AbortSignal | undefined,
    onProgress: (count: number, bytes: number, uploadedKeys: string[]) => void,
  ): Promise<void> {
    const smallKeys: string[] = [];
    const largeKeys: string[] = [];

    for (const key of keys) {
      const sz = sizes[key] ?? 0;

      if (sz < SYNC_SMALL_BLOB_BYTES) {
        smallKeys.push(key);
      } else {
        largeKeys.push(key);
      }
    }

    const uploadSingle = async (key: string, bytes: Uint8Array) => {
      await withRetry(
        async () => {
          const res = await fetch(
            `${session.serverUrl}/api/sync/blob?key=${encodeURIComponent(key)}`,
            {
              method: 'PUT',
              headers: {
                authorization: `Bearer ${session.token}`,
                'content-type': 'application/octet-stream',
              },
              body: Buffer.from(bytes),
              signal,
            },
          );

          if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(
              `Upload blob ${key} failed (${res.status})${text ? `: ${text}` : ''}.`,
            );
          }
        },
        3,
        signal,
      );
    };

    // Pack small blobs into ~2 MiB batches by estimated size.
    const smallBatches: string[][] = [];
    let currentBatch: string[] = [];
    let currentBatchBytes = 0;

    for (const key of smallKeys) {
      const sz = Math.max(sizes[key] ?? 1024, 1);

      if (
        currentBatch.length > 0 &&
        currentBatchBytes + sz > SYNC_BLOB_BATCH_BYTES
      ) {
        smallBatches.push(currentBatch);
        currentBatch = [];
        currentBatchBytes = 0;
      }

      currentBatch.push(key);
      currentBatchBytes += sz;
    }

    if (currentBatch.length > 0) smallBatches.push(currentBatch);

    await runWithConcurrency(
      smallBatches,
      SMALL_BLOB_BATCH_CONCURRENCY,
      async batchKeys => {
        if (signal?.aborted) return;

        const loaded: {key: string; bytes: Uint8Array}[] = [];
        let rawBytes = 0;

        for (const key of batchKeys) {
          const bytes = await readSyncBlob(key, {dataDir: dir});
          if (!bytes) continue;
          loaded.push({key, bytes});
          rawBytes += bytes.byteLength;
        }

        if (loaded.length === 0) {
          if (!signal?.aborted) {
            onProgress(batchKeys.length, 0, batchKeys);
          }

          return;
        }

        if (this.blobBatchSupported) {
          const blobs: Record<string, string> = {};

          for (const {key, bytes} of loaded) {
            blobs[key] = Buffer.from(
              bytes.buffer,
              bytes.byteOffset,
              bytes.byteLength,
            ).toString('base64');
          }

          const payload: SyncBlobBatch = {version: 1, blobs};

          try {
            await withRetry(
              async () => {
                const res = await fetch(
                  `${session.serverUrl}/api/sync/blobs-batch`,
                  {
                    method: 'POST',
                    headers: {
                      authorization: `Bearer ${session.token}`,
                      'content-type': 'application/json',
                      'content-encoding': 'gzip',
                    },
                    body: gzipSync(
                      Buffer.from(JSON.stringify(payload), 'utf8'),
                    ),
                    signal,
                  },
                );

                if (res.status === 404) {
                  this.blobBatchSupported = false;
                  throw new Error('BLOB_BATCH_UNSUPPORTED');
                }

                if (!res.ok) {
                  const text = await res.text().catch(() => '');
                  throw new Error(
                    `Upload blob batch failed (${res.status})${text ? `: ${text}` : ''}.`,
                  );
                }
              },
              3,
              signal,
            );

            if (!signal?.aborted) {
              onProgress(batchKeys.length, rawBytes, batchKeys);
            }

            return;
          } catch (err) {
            if (
              !(err instanceof Error) ||
              err.message !== 'BLOB_BATCH_UNSUPPORTED'
            ) {
              throw err;
            }
            // Fall through to individual PUTs for older servers without `/api/sync/blobs-batch`.
          }
        }

        await runWithConcurrency(
          loaded,
          LARGE_BLOB_CONCURRENCY,
          async ({key, bytes}) => {
            if (signal?.aborted) return;
            await uploadSingle(key, bytes);
          },
        );

        if (!signal?.aborted) {
          onProgress(batchKeys.length, rawBytes, batchKeys);
        }
      },
    );

    await runWithConcurrency(largeKeys, LARGE_BLOB_CONCURRENCY, async key => {
      if (signal?.aborted) return;
      const bytes = await readSyncBlob(key, {dataDir: dir});

      if (!bytes) {
        if (!signal?.aborted) {
          onProgress(1, 0, [key]);
        }

        return;
      }

      await uploadSingle(key, bytes);

      if (!signal?.aborted) {
        onProgress(1, bytes.byteLength, [key]);
      }
    });
  }

  /**
   * Incremental, chunked copy-down of the remote account into local PGlite + blobs (merge mode so local-only
   * threads and projects are never wiped when sign-in upload was skipped or disabled).
   */
  private async copyAccountToLocal(
    session: StoredAccountSession,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) return;

    const dir = this.dataDir();
    const opened = await openStorage(dir, serverFlag(dir));

    try {
      if (signal?.aborted) return;

      this.setSyncProgress({
        direction: 'download',
        stage: 'preparing',
        label: 'Checking cloud data to copy down…',
        done: 0,
        total: 0,
        bytesDone: 0,
        bytesTotal: 0,
      });

      const [remoteManifest, localManifest] = await Promise.all([
        this.fetchJson<SyncManifest>(session, '/api/sync/manifest', signal),
        buildSyncManifest(opened.storage, {dataDir: dir}),
      ]);

      if (signal?.aborted) return;

      const diff = diffSyncManifests(remoteManifest, localManifest, 'merge');
      const totalThreads = Object.keys(remoteManifest.threads).length;
      let bytesDone = 0;
      const bytesTotal = diff.blobBytes;

      // Step 1: download missing/changed blobs (up to 4 in flight).
      if (diff.blobKeys.length > 0 && !signal?.aborted) {
        let blobsDone = 0;

        this.setSyncProgress({
          direction: 'download',
          stage: 'blobs',
          label: `Downloading attachments (0 / ${diff.blobKeys.length})…`,
          done: 0,
          total: diff.blobKeys.length,
          bytesDone,
          bytesTotal,
          alreadySynced: diff.alreadySyncedThreads,
        });

        await runWithConcurrency(diff.blobKeys, 4, async key => {
          if (signal?.aborted) return;

          const bytes = await withRetry(
            async () => {
              const res = await fetch(
                `${session.serverUrl}/api/sync/blob?key=${encodeURIComponent(key)}`,
                {
                  headers: {authorization: `Bearer ${session.token}`},
                  signal,
                },
              );

              if (!res.ok) {
                const text = await res.text().catch(() => '');
                throw new Error(
                  `Download blob ${key} failed (${res.status})${text ? `: ${text}` : ''}.`,
                );
              }

              return new Uint8Array(await res.arrayBuffer());
            },
            3,
            signal,
          );

          if (signal?.aborted) return;

          await writeSyncBlob(key, bytes, {dataDir: dir});
          blobsDone++;
          bytesDone += bytes.byteLength;

          if (!signal?.aborted) {
            this.setSyncProgress({
              direction: 'download',
              stage: 'blobs',
              label: `Downloading attachments (${blobsDone} / ${diff.blobKeys.length})…`,
              done: blobsDone,
              total: diff.blobKeys.length,
              bytesDone,
              bytesTotal,
              alreadySynced: diff.alreadySyncedThreads,
            });
          }
        });
      }

      // Step 2: download threads in batches of 40 ids (each response gzipped).
      if (diff.threadIds.length > 0 && !signal?.aborted) {
        const FETCH_BATCH = 40;
        let threadsDone = 0;

        this.setSyncProgress({
          direction: 'download',
          stage: 'threads',
          label: `Downloading threads (${diff.alreadySyncedThreads} / ${totalThreads})…`,
          done: 0,
          total: diff.threadIds.length,
          bytesDone,
          bytesTotal,
          alreadySynced: diff.alreadySyncedThreads,
        });

        for (let i = 0; i < diff.threadIds.length; i += FETCH_BATCH) {
          if (signal?.aborted) return;

          const chunkIds = diff.threadIds.slice(i, i + FETCH_BATCH);
          const body = await withRetry(
            () =>
              this.postJson<{version: 1; threads: Record<string, unknown>}>(
                session,
                '/api/sync/threads/fetch',
                {ids: chunkIds},
                signal,
              ),
            3,
            signal,
          );

          if (signal?.aborted) return;

          await importSyncThreadBatch(opened.storage, {
            version: 1,
            mode: 'merge',
            threads: body.threads as Record<string, never>,
          });

          threadsDone += chunkIds.length;

          if (!signal?.aborted) {
            this.setSyncProgress({
              direction: 'download',
              stage: 'threads',
              label: `Downloading threads (${threadsDone + diff.alreadySyncedThreads} / ${totalThreads})…`,
              done: threadsDone,
              total: diff.threadIds.length,
              bytesDone,
              bytesTotal,
              alreadySynced: diff.alreadySyncedThreads,
            });
          }
        }
      }

      if (signal?.aborted) return;

      // Step 3: apply workspace metadata last.
      this.setSyncProgress({
        direction: 'download',
        stage: 'meta',
        label: 'Finishing local workspace…',
        done: 1,
        total: 1,
        bytesDone,
        bytesTotal,
        alreadySynced: diff.alreadySyncedThreads,
      });

      const meta = await withRetry(
        () => this.fetchJson<SyncMeta>(session, '/api/sync/meta', signal),
        3,
        signal,
      );

      if (signal?.aborted) return;

      await importSyncMeta(opened.storage, meta, 'merge', plainCipher);
    } finally {
      await opened.storage.close?.();
    }
  }

  private async fetchJson<T>(
    session: StoredAccountSession,
    path: string,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetch(`${session.serverUrl}${path}`, {
      headers: {
        authorization: `Bearer ${session.token}`,
        'accept-encoding': 'gzip',
      },
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Sync request ${path} failed (${res.status})${text ? `: ${text}` : ''}.`,
      );
    }

    return (await res.json()) as T;
  }

  private async postJson<T>(
    session: StoredAccountSession,
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetch(`${session.serverUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'accept-encoding': 'gzip',
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Sync request ${path} failed (${res.status})${text ? `: ${text}` : ''}.`,
      );
    }

    return (await res.json()) as T;
  }

  private async postGzipJson(
    session: StoredAccountSession,
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const compressed = gzipSync(Buffer.from(JSON.stringify(body), 'utf8'), {
      level: 6,
    });

    const res = await fetch(`${session.serverUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'content-encoding': 'gzip',
        'accept-encoding': 'gzip',
      },
      body: compressed,
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Sync upload ${path} failed (${res.status})${text ? `: ${text}` : ''}.`,
      );
    }

    return res.json().catch(() => ({}));
  }

  /** Spins up a one-shot loopback HTTP server on 127.0.0.1, opens `/auth/start` in the system browser, and awaits `?code=`. */
  private runLoopbackAuth(base: string, challenge: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeSignIn = undefined;
        server.close();
        fn();
      };

      const server = createServer(
        (req: IncomingMessage, res: ServerResponse) => {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');

          if (url.pathname !== '/callback') {
            res.writeHead(404);
            res.end();

            return;
          }

          const code = url.searchParams.get('code');
          const err = url.searchParams.get('error');

          res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
          res.end(
            `<!doctype html><meta charset="utf-8"><title>n8n Loop</title>
            <body style="font:15px/1.5 -apple-system,system-ui,sans-serif;padding:48px;color:#111;background:#fafafa">
              <h2>${code ? 'Signed in to n8n Loop' : 'Sign-in cancelled'}</h2>
              <p>${code ? 'You can close this tab and return to n8n Loop.' : (err ?? 'No code received.')}</p>
            </body>`,
          );

          if (code) finish(() => resolve(code));
          else
            finish(() =>
              reject(new Error(err || 'Sign-in did not return a code.')),
            );
        },
      );

      const timer = setTimeout(() => {
        finish(() => reject(new Error('Sign-in timed out.')));
      }, SIGN_IN_TIMEOUT_MS);

      this.activeSignIn = {
        cancel: () => finish(() => reject(new Error('Sign-in cancelled.'))),
      };

      server.on('error', err => finish(() => reject(err)));

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();

        if (!addr || typeof addr === 'string') {
          finish(() => reject(new Error("Couldn't open loopback callback.")));

          return;
        }

        const redirect = `http://127.0.0.1:${addr.port}/callback`;
        const device = `Desktop (${hostname()})`;
        const startUrl = `${base}/auth/start?${new URLSearchParams({
          redirect,
          challenge,
          device,
        })}`;

        void shell.openExternal(startUrl).catch(err => {
          finish(() => reject(err));
        });
      });
    });
  }
}
