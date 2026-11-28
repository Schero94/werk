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

import {
  exportStorageSnapshot,
  importStorageSnapshot,
  openStorage,
  plainCipher,
  type StorageSnapshot,
} from '@n8n-loop/host';
import type {
  AccountStatus,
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
      ...(this.error && {error: this.error}),
    };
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
      this.error = undefined;
      this.save();

      // Best-effort sync of local `gh auth token` into the account so cloud sandboxes can clone immediately.
      await this.syncGhToken().catch(() => {});

      await hooks.onSignedIn(nextSession);
      this.emit();

      return this.status();
    } catch (err) {
      this.busy = undefined;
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

  /** Exports local storage and blobs and merges them into the remote account via `POST /api/snapshot`. */
  private async uploadLocalToAccount(
    session: StoredAccountSession,
  ): Promise<void> {
    const dir = this.dataDir();
    const opened = await openStorage(dir, serverFlag(dir));

    try {
      const snapshot = await exportStorageSnapshot(
        opened.storage,
        plainCipher,
        dir,
      );

      const res = await fetch(`${session.serverUrl}/api/snapshot`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${session.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(snapshot),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(
          `Upload failed (${res.status})${text ? `: ${text}` : ''}.`,
        );
      }
    } finally {
      await opened.storage.close?.();
    }
  }

  /** Fetches the remote account's snapshot via `GET /api/snapshot` and replaces local storage + blobs. */
  private async copyAccountToLocal(
    session: StoredAccountSession,
  ): Promise<void> {
    const res = await fetch(`${session.serverUrl}/api/snapshot`, {
      headers: {authorization: `Bearer ${session.token}`},
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Couldn't copy account data down (${res.status})${text ? `: ${text}` : ''}.`,
      );
    }

    const snapshot = (await res.json()) as StorageSnapshot;
    const dir = this.dataDir();
    const opened = await openStorage(dir, serverFlag(dir));

    try {
      await importStorageSnapshot(
        opened.storage,
        snapshot,
        'replace',
        plainCipher,
        dir,
      );
    } finally {
      await opened.storage.close?.();
    }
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
