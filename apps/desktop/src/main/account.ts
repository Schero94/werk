import {createHash, randomBytes} from 'node:crypto';

import {
  buildSyncManifest,
  diffSyncManifests,
  EAGER_BLOB_PREFIXES,
  exportSyncMeta,
  hostId,
  importSyncMeta,
  importSyncThreadBatch,
  measureStorage as measureLocalStorage,
  openStorage,
  optimizeStorage as optimizeLocalStorage,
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
import {callRemoteHost} from '@n8n-loop/protocol/host-api/http-transport';
import type {
  AccountStatus,
  AccountSyncProgress,
  GhTokenSyncResult,
  StorageOptimizeResult,
  StorageUsage,
} from '@n8n-loop/protocol/host-api/types';

import {
  base64url,
  gzipAsync,
  readGhToken,
  runLoopbackAuth,
  runWithConcurrency,
  sha256Hex,
  withRetry,
} from './account/oauth';
import {
  clearPendingSync as clearPendingSyncFile,
  DEFAULT_SERVER_URL,
  loadAccountState,
  normalizeServerUrl,
  type PendingBackgroundSync,
  readPendingSync as readPendingSyncFile,
  saveAccountState,
  type StoredAccountSession,
  writePendingSync as writePendingSyncFile,
} from './account/session-store';
import {serverFlag} from './server-flag';

export type {StoredAccountSession};

/** Optional host-lifecycle hooks used when initial sync transitions the desktop between local and cloud hosts. */
export interface AccountSyncHooks {
  /** Pause/close the local host before reading or writing local storage so there is no concurrent writer. */
  beforeExportLocal?: () => Promise<void>;
  /** Restart the local host if sync is cancelled, fails, or stays on local storage. */
  rollbackLocal?: () => Promise<void>;
  /** Switch the app to the cloud host once initial sync completes. */
  onSignedIn?: (session: StoredAccountSession) => Promise<void>;
}

/** Number of most recent threads synced before switching the app to signed-in mode (~5–10s). */
const PRIORITY_THREAD_COUNT = 25;
/** Concurrent thread batch uploads (`POST /api/sync/threads`) — matches the server's 3-slot semaphore. */
const THREAD_BATCH_CONCURRENCY = 3;
/** Concurrent small-blob batch uploads (`POST /api/sync/blobs-batch`). */
const SMALL_BLOB_BATCH_CONCURRENCY = 2;
/** Concurrent large-blob uploads (`PUT /api/sync/blob`). */
const LARGE_BLOB_CONCURRENCY = 4;

/**
 * Single source of truth for whether a stored account session has completed initial sync and may use the remote
 * cloud host. Legacy sessions without an explicit `synced: true` stay on the local host until synced.
 */
function isSessionSynced(session: StoredAccountSession | null): boolean {
  return session?.synced === true;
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
  private loaded = false;
  private hasUnreadableSession = false;
  private unexpectedSignOut: {reason: string; email?: string} | undefined;
  private unauthorizedCheck: Promise<void> | null = null;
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
    options?: {deferLoad?: boolean},
  ) {
    this.dataDir = dataDir;
    this.onChanged = onChanged;
    if (!options?.deferLoad) this.init();
  }

  /** Loads the persisted session from disk/keychain once Electron is ready (`app.whenReady()`). */
  init(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.load();
  }

  /** Current session if signed in; null when signed out. */
  get current(): StoredAccountSession | null {
    return this.session;
  }

  /** Whether the desktop should connect to the remote cloud host (only after initial sync completes). */
  get usesRemoteHost(): boolean {
    return isSessionSynced(this.session);
  }

  status(): AccountStatus {
    const cloudActive = this.usesRemoteHost;

    return {
      signedIn: Boolean(this.session),
      cloudActive,
      serverUrl: this.serverUrl,
      autoSync: this.autoSync,
      ...(this.session && !cloudActive && {pendingInitialSync: true}),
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
      ...(this.unexpectedSignOut && {
        unexpectedSignOut: this.unexpectedSignOut,
      }),
    };
  }

  /** Clears the unexpected sign-out notice once the user has dismissed it. */
  dismissUnexpectedSignOut(): AccountStatus {
    if (!this.unexpectedSignOut) return this.status();
    this.unexpectedSignOut = undefined;
    this.emit();

    return this.status();
  }

  /**
   * Called when a cloud RPC returns 401. Confirms against `GET /api/me` so transient proxy/DB blips never log the
   * user out; only a confirmed 401 clears the local session and surfaces the unexpected sign-out popup.
   */
  handleUnauthorized(hooks: {onSignedOut: () => Promise<void>}): Promise<void> {
    if (this.unauthorizedCheck) return this.unauthorizedCheck;
    const active = this.session;
    if (!active || this.busy === 'signing-out') return Promise.resolve();

    const check = (async () => {
      let confirmed = false;

      try {
        const res = await fetch(`${active.serverUrl}/api/me`, {
          headers: {authorization: `Bearer ${active.token}`},
        });

        confirmed = res.status === 401;
      } catch {
        // Network or server outage: keep the session intact.
        return;
      }

      if (!confirmed) return;
      if (this.session?.token !== active.token) return;
      if (this.busy === 'signing-out') return;

      const wasRemote = this.usesRemoteHost;
      await this.stopBackgroundSync();
      this.clearPendingSync();

      this.session = null;
      this.hasUnreadableSession = false;
      this.busy = undefined;
      this.syncProgress = undefined;
      this.error = undefined;
      this.unexpectedSignOut = {
        reason:
          'Your cloud session is no longer active. It may have been ended from another device or reset on the server.',
        email: active.email,
      };

      this.save();
      this.emit();

      if (wasRemote) {
        await hooks.onSignedOut();
      }
    })().finally(() => {
      this.unauthorizedCheck = null;
    });

    this.unauthorizedCheck = check;

    return check;
  }

  private setSyncProgress(progress: AccountSyncProgress | undefined): void {
    this.syncProgress = progress;
    this.emit();
  }

  private emit(): void {
    this.onChanged(this.status());
  }

  private load(): void {
    const state = loadAccountState(this.dataDir());
    this.session = state.session;
    this.serverUrl = state.serverUrl;
    this.autoSync = state.autoSync;
    this.hasUnreadableSession = Boolean(state.hasUnreadableSession);

    if (state.loadError) {
      this.unexpectedSignOut = {reason: state.loadError};
    }
  }

  private save(): void {
    // Never overwrite a session file we couldn't decrypt (e.g. locked keychain); wait for explicit sign-in or sign-out.
    if (!this.session && this.hasUnreadableSession) return;

    saveAccountState(this.dataDir(), {
      session: this.session,
      serverUrl: this.serverUrl,
      autoSync: this.autoSync,
    });
  }

  private readPendingSync(): PendingBackgroundSync | null {
    return readPendingSyncFile(this.dataDir());
  }

  private writePendingSync(state: PendingBackgroundSync): void {
    writePendingSyncFile(this.dataDir(), state);
  }

  private clearPendingSync(): void {
    clearPendingSyncFile(this.dataDir());
  }

  /** Resumes any unfinished background upload from an earlier fast sign-in (safe to call on startup). */
  resumeBackgroundSyncIfNeeded(): void {
    if (!this.session || !this.usesRemoteHost) return;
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
  startSyncUpload(hooks?: AccountSyncHooks): AccountStatus {
    const active = this.session;

    if (!active) {
      throw new Error('Sign in before syncing local data to the cloud.');
    }

    if (this.busy || this.bgSyncAbort) {
      return this.status();
    }

    this.error = undefined;
    void this.runManualUpload(active, hooks);

    return this.status();
  }

  /** Starts an explicit background download of cloud account data into local storage. */
  startSyncDownload(hooks?: AccountSyncHooks): AccountStatus {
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
    void this.runManualDownload(active, hooks);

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

  /** Measures the current size of local synced blob storage on disk. */
  async storageUsage(): Promise<StorageUsage> {
    return measureLocalStorage(this.dataDir());
  }

  /** Optimizes local synced blob storage (legacy preview CAS migration, gzipping logs/patches, GC). */
  async optimizeStorage(): Promise<StorageOptimizeResult> {
    if (this.busy || this.syncProgress) {
      throw new Error('Wait for sync to finish before optimizing storage.');
    }

    return optimizeLocalStorage(this.dataDir());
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
        synced: false,
      };

      let hasPendingBackground = false;

      if (this.autoSync) {
        this.busy = 'uploading';
        this.error = undefined;
        this.emit();

        const controller = new AbortController();
        this.authSyncAbort = controller;

        try {
          const result = await this.runInitialCutover(
            nextSession,
            controller.signal,
            hooks,
            {
              persistSession: () => {
                this.session = nextSession;
                this.hasUnreadableSession = false;
                this.unexpectedSignOut = undefined;
                this.busy = undefined;
                this.syncProgress = undefined;
                this.error = undefined;
                this.save();
              },
              revertOnSwitchFailure: () => {
                this.session = null;
                this.save();
              },
            },
          );

          hasPendingBackground = result.hasPendingBackground;

          if (!result.switched) {
            this.session = nextSession;
            this.hasUnreadableSession = false;
            this.unexpectedSignOut = undefined;
            this.busy = undefined;
            this.syncProgress = undefined;
            this.error = undefined;
            this.save();
          }
        } finally {
          if (this.authSyncAbort === controller) this.authSyncAbort = null;
        }
      } else {
        this.clearPendingSync();
        this.session = nextSession;
        this.hasUnreadableSession = false;
        this.unexpectedSignOut = undefined;
        this.busy = undefined;
        this.syncProgress = undefined;
        this.error = undefined;
        this.save();
      }

      this.emit();

      if (hasPendingBackground && this.usesRemoteHost) {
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

    const wasRemote = this.usesRemoteHost;

    // Stop any background upload before copying down cloud state so local PGlite has no concurrent reader.
    await this.stopBackgroundSync();
    this.clearPendingSync();

    this.busy = 'signing-out';
    this.error = undefined;
    this.emit();

    if (wasRemote && this.autoSync) {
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
    this.hasUnreadableSession = false;
    this.unexpectedSignOut = undefined;
    this.busy = undefined;
    this.syncProgress = undefined;
    this.error = undefined;
    this.save();

    if (wasRemote) {
      await hooks.onSignedOut();
    }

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
    // Avoid pre-creating cloud settings.json/auth.json via token sync before initial upload completes.
    if (!isSessionSynced(active)) return {status: 'missing'};

    const token = await readGhToken();

    if (!token) {
      return {status: 'missing'};
    }

    const hash = sha256Hex(token);

    if (!force && active.ghTokenHash === hash) {
      return {status: 'unchanged'};
    }

    await callRemoteHost(
      {base: active.serverUrl, token: active.token},
      'updateSettings',
      [{gitToken: token}],
    );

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
      const ws = await callRemoteHost<{
        threads?: {id: string; title?: string; busy?: boolean}[];
      }>({base: session.serverUrl, token: session.token}, 'getWorkspace', [], {
        signal,
      });

      const running = (ws?.threads ?? []).filter(t => t.busy);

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

    this.setSyncProgress({
      direction: 'upload',
      stage: 'preparing',
      label: 'Optimizing local storage…',
      done: 0,
      total: 0,
      bytesDone: 0,
      bytesTotal: 0,
    });

    try {
      await optimizeLocalStorage(dir, {signal});
    } catch (err) {
      if (!signal?.aborted) {
        console.warn('Local storage optimization before sync failed:', err);
      }
    }

    if (signal?.aborted) return false;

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
            {...meta, mode: 'merge', hostId: hostId(dir)},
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

  /**
   * Unified cutover gate for transitioning the desktop from local storage to the remote cloud host.
   * Used by both `signIn()` (when `autoSync` is enabled) and `runManualUpload()` (when `!isSessionSynced(session)`).
   *
   * Guarantees:
   * 1. Local host is paused (`beforeExportLocal`) before reading local storage.
   * 2. Local data is uploaded via `uploadLocalToAccount`.
   * 3. `session.synced` only flips to `true` (and `onSignedIn` only runs) if upload completes without abort.
   * 4. On abort or failure, `session.synced` stays `false`, pending sync is cleared on abort, and `rollbackLocal`
   *    restarts the local host so the user is never stranded.
   * 5. Best-effort `syncGhToken()` runs only after the cutover succeeds.
   */
  private async runInitialCutover(
    session: StoredAccountSession,
    signal: AbortSignal,
    hooks?: AccountSyncHooks,
    opts?: {
      persistSession: () => void;
      revertOnSwitchFailure: () => void;
    },
  ): Promise<{switched: boolean; hasPendingBackground: boolean}> {
    let stoppedLocal = false;
    let switched = false;

    try {
      if (signal.aborted) {
        this.clearPendingSync();

        return {switched: false, hasPendingBackground: false};
      }

      await hooks?.beforeExportLocal?.();
      stoppedLocal = true;

      if (signal.aborted) {
        this.clearPendingSync();

        return {switched: false, hasPendingBackground: false};
      }

      const hasPendingBackground = await this.uploadLocalToAccount(
        session,
        signal,
      );

      if (signal.aborted) {
        this.clearPendingSync();

        return {switched: false, hasPendingBackground: false};
      }

      session.synced = true;
      opts?.persistSession();

      try {
        await hooks?.onSignedIn?.(session);
        switched = true;
      } catch (switchErr) {
        session.synced = false;
        opts?.revertOnSwitchFailure();
        throw switchErr;
      }

      // Best-effort sync of local `gh auth token` into the account after initial sync completes so cloud sandboxes
      // can clone immediately without pre-creating empty cloud settings/auth before the first upload.
      await this.syncGhToken().catch(() => {});

      return {switched: true, hasPendingBackground};
    } catch (err) {
      if (signal.aborted) {
        this.clearPendingSync();

        return {switched: false, hasPendingBackground: false};
      }

      throw err;
    } finally {
      if (stoppedLocal && !switched) {
        await hooks?.rollbackLocal?.().catch(() => {});
      }
    }
  }

  /**
   * Runs a manual upload of local data into the cloud account.
   * When the session has not yet completed initial sync (`!isSessionSynced(session)`), delegates to
   * `runInitialCutover` so pausing local storage, switching to the cloud host, and rolling back on cancel/failure
   * go through the exact same gate as `signIn()`.
   */
  private runManualUpload(
    session: StoredAccountSession,
    hooks?: AccountSyncHooks,
  ): Promise<void> {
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
      const needsInitialCutover = !isSessionSynced(session);
      let hasPending = false;

      try {
        if (prev) await prev.catch(() => {});
        if (controller.signal.aborted) return;

        if (needsInitialCutover) {
          const result = await this.runInitialCutover(
            session,
            controller.signal,
            hooks,
            {
              persistSession: () => this.save(),
              revertOnSwitchFailure: () => this.save(),
            },
          );

          hasPending = result.hasPendingBackground;
        } else {
          hasPending = await this.uploadLocalToAccount(
            session,
            controller.signal,
          );
        }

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

      if (hasPending && !controller.signal.aborted && this.usesRemoteHost) {
        await this.runBackgroundSync(session);
      }
    })();

    this.bgSyncPromise = task;

    return task;
  }

  /**
   * Runs a manual download of cloud account data into local storage.
   * When the desktop is still running on the local host (`!isSessionSynced(session)`), pauses the local host around
   * the write so local PGlite has no concurrent writer, then restarts it.
   */
  private runManualDownload(
    session: StoredAccountSession,
    hooks?: AccountSyncHooks,
  ): Promise<void> {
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
      const pauseLocal = !isSessionSynced(session);
      let stoppedLocal = false;

      try {
        if (prev) await prev.catch(() => {});
        if (controller.signal.aborted) return;

        if (pauseLocal) {
          await hooks?.beforeExportLocal?.();
          stoppedLocal = true;
          if (controller.signal.aborted) return;
        }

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
        if (stoppedLocal) {
          await hooks?.rollbackLocal?.().catch(() => {});
        }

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
                    body: await gzipAsync(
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
    const compressed = await gzipAsync(
      Buffer.from(JSON.stringify(body), 'utf8'),
      {level: 6},
    );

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
    return runLoopbackAuth(base, challenge, handle => {
      this.activeSignIn = handle;
    });
  }
}
