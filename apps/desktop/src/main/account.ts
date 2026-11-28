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
  exportSyncMeta,
  importSyncMeta,
  importSyncThreadBatch,
  openStorage,
  plainCipher,
  readSyncBlob,
  SYNC_THREAD_BATCH_BYTES,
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
  /** Base64 safeStorage-encrypted JSON of `StoredAccountSession`, or plain JSON when safeStorage is unavailable. */
  encrypted?: string;
  plain?: StoredAccountSession;
}

const DEFAULT_SERVER_URL =
  process.env.N8N_LOOP_ACCOUNT_SERVER ??
  'https://n8n-loop-804240560056.europe-west1.run.app';

const ACCOUNT_FILE = 'account-session.json';
const SIGN_IN_TIMEOUT_MS = 3 * 60 * 1000;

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
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;

  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i + 1 >= attempts) break;
      await new Promise(resolve => setTimeout(resolve, 400 * 2 ** i));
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
  private busy: AccountStatus['busy'] | undefined;
  private syncProgress: AccountSyncProgress | undefined;
  private error: string | undefined;
  private activeSignIn: {cancel: () => void} | undefined;

  constructor(
    private readonly dataDir: () => string,
    private readonly onChanged: (status: AccountStatus) => void,
  ) {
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
      if (this.serverUrl === DEFAULT_SERVER_URL) {
        rmSync(file, {force: true});
      } else {
        const body: StoredAccountFile = {serverUrl: this.serverUrl};
        writeFileSync(file, JSON.stringify(body, null, 2), {mode: 0o600});
      }

      return;
    }

    const body: StoredAccountFile = {serverUrl: this.serverUrl};

    if (safeStorage.isEncryptionAvailable()) {
      body.encrypted = safeStorage
        .encryptString(JSON.stringify(this.session))
        .toString('base64');
    } else {
      body.plain = this.session;
    }

    writeFileSync(file, JSON.stringify(body, null, 2), {mode: 0o600});
  }

  setServerUrl(raw: string): AccountStatus {
    this.serverUrl = normalizeServerUrl(raw);
    this.save();
    this.emit();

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

      this.busy = 'uploading';
      this.error = undefined;
      this.emit();

      let stoppedLocal = false;

      try {
        await hooks.beforeExportLocal();
        stoppedLocal = true;
        await this.uploadLocalToAccount(nextSession);
      } catch (uploadErr) {
        if (stoppedLocal) {
          await hooks.rollbackLocal?.().catch(() => {});
        }

        throw uploadErr;
      }

      this.session = nextSession;
      this.busy = undefined;
      this.syncProgress = undefined;
      this.error = undefined;
      this.save();

      // Best-effort sync of local `gh auth token` into the account so cloud sandboxes can clone immediately.
      await this.syncGhToken().catch(() => {});

      await hooks.onSignedIn(nextSession);
      this.emit();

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

    this.busy = 'signing-out';
    this.error = undefined;
    this.emit();

    try {
      await this.assertNoRunningCloudTurn(active);
      await this.copyAccountToLocal(active);
    } catch (err) {
      this.busy = undefined;
      this.syncProgress = undefined;
      this.error =
        err instanceof Error
          ? err.message
          : `Couldn't copy account data down: ${String(err)}`;

      this.emit();
      throw err;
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
   * Chunked, resumable upload of local storage + blobs to the remote account:
   * 1. Diff local vs remote `/api/sync/manifest` so retries skip already-synced threads & blobs.
   * 2. Upload missing/changed blobs with bounded concurrency (4).
   * 3. Upload missing/newer threads in ~2 MiB gzipped batches.
   * 4. Commit workspace metadata (`POST /api/sync/meta`) last so readers never see dangling pointers.
   */
  private async uploadLocalToAccount(
    session: StoredAccountSession,
  ): Promise<void> {
    const dir = this.dataDir();
    const opened = await openStorage(dir, serverFlag(dir));

    try {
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
        this.fetchJson<SyncManifest>(session, '/api/sync/manifest'),
      ]);

      const diff = diffSyncManifests(localManifest, remoteManifest, 'merge');
      const totalThreads = Object.keys(localManifest.threads).length;
      let bytesDone = 0;
      const bytesTotal = diff.blobBytes;

      // Step 1: upload blobs first (up to 4 in flight) with per-item retry.
      if (diff.blobKeys.length > 0) {
        let blobsDone = 0;

        this.setSyncProgress({
          direction: 'upload',
          stage: 'blobs',
          label: `Uploading attachments (0 / ${diff.blobKeys.length})…`,
          done: 0,
          total: diff.blobKeys.length,
          bytesDone,
          bytesTotal,
          alreadySynced: diff.alreadySyncedThreads,
        });

        await runWithConcurrency(diff.blobKeys, 4, async key => {
          const bytes = await readSyncBlob(key, {dataDir: dir});
          if (!bytes) return;

          await withRetry(async () => {
            const res = await fetch(
              `${session.serverUrl}/api/sync/blob?key=${encodeURIComponent(key)}`,
              {
                method: 'PUT',
                headers: {
                  authorization: `Bearer ${session.token}`,
                  'content-type': 'application/octet-stream',
                },
                body: Buffer.from(bytes),
              },
            );

            if (!res.ok) {
              const text = await res.text().catch(() => '');
              throw new Error(
                `Upload blob ${key} failed (${res.status})${text ? `: ${text}` : ''}.`,
              );
            }
          });

          blobsDone++;
          bytesDone += bytes.byteLength;
          this.setSyncProgress({
            direction: 'upload',
            stage: 'blobs',
            label: `Uploading attachments (${blobsDone} / ${diff.blobKeys.length})…`,
            done: blobsDone,
            total: diff.blobKeys.length,
            bytesDone,
            bytesTotal,
            alreadySynced: diff.alreadySyncedThreads,
          });
        });
      }

      // Step 2: upload thread histories in ~2 MiB gzipped chunks.
      let threadsDone = 0;
      let batch: Record<string, unknown> = {};
      let batchBytes = 0;
      let batchCount = 0;

      const flushBatch = async () => {
        if (batchCount === 0) return;
        const payload = {
          version: 1 as const,
          mode: 'merge' as const,
          threads: batch,
        };

        const sentCount = batchCount;
        batch = {};
        batchBytes = 0;
        batchCount = 0;

        await withRetry(() =>
          this.postGzipJson(session, '/api/sync/threads', payload),
        );

        threadsDone += sentCount;
        this.setSyncProgress({
          direction: 'upload',
          stage: 'threads',
          label: `Uploading threads (${threadsDone + diff.alreadySyncedThreads} / ${totalThreads})…`,
          done: threadsDone,
          total: diff.threadIds.length,
          bytesDone,
          bytesTotal,
          alreadySynced: diff.alreadySyncedThreads,
        });
      };

      if (diff.threadIds.length > 0) {
        this.setSyncProgress({
          direction: 'upload',
          stage: 'threads',
          label: `Uploading threads (${diff.alreadySyncedThreads} / ${totalThreads})…`,
          done: 0,
          total: diff.threadIds.length,
          bytesDone,
          bytesTotal,
          alreadySynced: diff.alreadySyncedThreads,
        });

        for (const id of diff.threadIds) {
          const data = await opened.storage.threadLog.read(id);
          const est = Buffer.byteLength(JSON.stringify(data), 'utf8');

          if (batchCount > 0 && batchBytes + est > SYNC_THREAD_BATCH_BYTES) {
            await flushBatch();
          }

          batch[id] = data;
          batchBytes += est;
          batchCount++;

          if (batchBytes >= SYNC_THREAD_BATCH_BYTES) {
            await flushBatch();
          }
        }

        await flushBatch();
      }

      // Step 3: commit workspace metadata last so all referenced threads & blobs already exist.
      this.setSyncProgress({
        direction: 'upload',
        stage: 'meta',
        label: 'Finishing workspace sync…',
        done: 1,
        total: 1,
        bytesDone,
        bytesTotal,
        alreadySynced: diff.alreadySyncedThreads,
      });

      const meta = await exportSyncMeta(opened.storage, plainCipher);
      await withRetry(() =>
        this.postGzipJson(session, '/api/sync/meta', {...meta, mode: 'merge'}),
      );
    } finally {
      await opened.storage.close?.();
    }
  }

  /**
   * Incremental, chunked copy-down of the remote account into local PGlite + blobs on sign-out.
   * Only transfers threads and blobs that differ from what is already in local PGlite.
   */
  private async copyAccountToLocal(
    session: StoredAccountSession,
  ): Promise<void> {
    const dir = this.dataDir();
    const opened = await openStorage(dir, serverFlag(dir));

    try {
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
        this.fetchJson<SyncManifest>(session, '/api/sync/manifest'),
        buildSyncManifest(opened.storage, {dataDir: dir}),
      ]);

      const diff = diffSyncManifests(remoteManifest, localManifest, 'replace');
      const totalThreads = Object.keys(remoteManifest.threads).length;
      let bytesDone = 0;
      const bytesTotal = diff.blobBytes;

      // Step 1: download missing/changed blobs (up to 4 in flight).
      if (diff.blobKeys.length > 0) {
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
          const bytes = await withRetry(async () => {
            const res = await fetch(
              `${session.serverUrl}/api/sync/blob?key=${encodeURIComponent(key)}`,
              {headers: {authorization: `Bearer ${session.token}`}},
            );

            if (!res.ok) {
              const text = await res.text().catch(() => '');
              throw new Error(
                `Download blob ${key} failed (${res.status})${text ? `: ${text}` : ''}.`,
              );
            }

            return new Uint8Array(await res.arrayBuffer());
          });

          await writeSyncBlob(key, bytes, {dataDir: dir});
          blobsDone++;
          bytesDone += bytes.byteLength;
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
        });
      }

      // Step 2: download threads in batches of 40 ids (each response gzipped).
      if (diff.threadIds.length > 0) {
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
          const chunkIds = diff.threadIds.slice(i, i + FETCH_BATCH);
          const body = await withRetry(() =>
            this.postJson<{version: 1; threads: Record<string, unknown>}>(
              session,
              '/api/sync/threads/fetch',
              {ids: chunkIds},
            ),
          );

          await importSyncThreadBatch(opened.storage, {
            version: 1,
            mode: 'replace',
            threads: body.threads as Record<string, never>,
          });

          threadsDone += chunkIds.length;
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

      const meta = await withRetry(() =>
        this.fetchJson<SyncMeta>(session, '/api/sync/meta'),
      );

      await importSyncMeta(opened.storage, meta, 'replace', plainCipher);
    } finally {
      await opened.storage.close?.();
    }
  }

  private async fetchJson<T>(
    session: StoredAccountSession,
    path: string,
  ): Promise<T> {
    const res = await fetch(`${session.serverUrl}${path}`, {
      headers: {
        authorization: `Bearer ${session.token}`,
        'accept-encoding': 'gzip',
      },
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
  ): Promise<T> {
    const res = await fetch(`${session.serverUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
        'accept-encoding': 'gzip',
      },
      body: JSON.stringify(body),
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
