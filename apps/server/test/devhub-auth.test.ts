import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import {test} from 'node:test';

import {KeyCipher, type Sql, type SqlValue} from '@n8n-loop/host';

import {accountGate} from '../src/account-gate';
import type {AccountHosts} from '../src/account-hosts';
import {AccountDirectory} from '../src/accounts';
import {readConfig} from '../src/env';
import {createHttpServer} from '../src/http';
import {SignIn, SignInError} from '../src/sign-in';

/**
 * Lightweight in-memory `Sql` implementation for unit-testing `AccountDirectory`
 * without requiring an external Postgres instance.
 */
class FakeDirectorySql implements Sql {
  readonly accounts = new Map<
    string,
    {id: string; email: string; name: string; created_at: number}
  >();

  readonly logins = new Map<
    string,
    {issuer: string; subject: string; account_id: string; email: string}
  >();

  readonly sessions = new Map<
    string,
    {
      id: string;
      account_id: string;
      token_hash: string;
      device: string;
      created_at: number;
      last_seen_at: number;
    }
  >();

  readonly providerTokens = new Map<
    string,
    {
      account_id: string;
      issuer: string;
      encrypted_access_token: string;
      encrypted_refresh_token: string | null;
      expires_at: number;
      updated_at: number;
    }
  >();

  async exec(): Promise<void> {
    // Schema DDL is a no-op for the in-memory store.
  }

  async transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T> {
    return fn(this);
  }

  async close(): Promise<void> {}

  async query<T = Record<string, unknown>>(
    text: string,
    params: readonly SqlValue[] = [],
  ): Promise<T[]> {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase();

    if (sql.startsWith('select account_id from logins where issuer = $1')) {
      const row = this.logins.get(`${params[0]}\0${params[1]}`);

      return (row ? [{account_id: row.account_id}] : []) as T[];
    }

    if (
      sql.startsWith(
        'select id, email, name, created_at::text from accounts where id = $1',
      )
    ) {
      const row = this.accounts.get(String(params[0]));

      return (
        row
          ? [
              {
                id: row.id,
                email: row.email,
                name: row.name,
                created_at: String(row.created_at),
              },
            ]
          : []
      ) as T[];
    }

    if (
      sql.startsWith(
        'select id, email, name, created_at::text from accounts where lower(email) = $1',
      )
    ) {
      const target = String(params[0]).toLowerCase();
      const matches = [...this.accounts.values()]
        .filter(a => a.email.toLowerCase() === target)
        .sort((a, b) => a.created_at - b.created_at);

      return (
        matches[0]
          ? [
              {
                id: matches[0].id,
                email: matches[0].email,
                name: matches[0].name,
                created_at: String(matches[0].created_at),
              },
            ]
          : []
      ) as T[];
    }

    if (sql.startsWith('insert into accounts')) {
      const [id, email, name, createdAt] = params as [
        string,
        string,
        string,
        number,
      ];

      this.accounts.set(id, {id, email, name, created_at: createdAt});

      return [] as T[];
    }

    if (sql.startsWith('update accounts set email = $2, name = $3')) {
      const [id, email, name] = params as [string, string, string];
      const existing = this.accounts.get(id);

      if (existing) {
        existing.email = email;
        existing.name = name;
      }

      return [] as T[];
    }

    if (sql.startsWith('insert into logins')) {
      const [issuer, subject, accountId, email] = params as [
        string,
        string,
        string,
        string,
      ];

      this.logins.set(`${issuer}\0${subject}`, {
        issuer,
        subject,
        account_id: accountId,
        email,
      });

      return [] as T[];
    }

    if (sql.startsWith('update logins set email = $3')) {
      const [issuer, subject, email] = params as [string, string, string];
      const existing = this.logins.get(`${issuer}\0${subject}`);
      if (existing) existing.email = email;

      return [] as T[];
    }

    if (sql.startsWith('insert into sessions')) {
      const [id, accountId, tokenHash, device, at] = params as [
        string,
        string,
        string,
        string,
        number,
      ];

      this.sessions.set(id, {
        id,
        account_id: accountId,
        token_hash: tokenHash,
        device,
        created_at: at,
        last_seen_at: at,
      });

      return [] as T[];
    }

    if (sql.startsWith('insert into provider_tokens')) {
      const [accountId, issuer, encAccess, encRefresh, expiresAt, updatedAt] =
        params as [string, string, string, string | null, number, number];

      const key = `${accountId}\0${issuer}`;
      const prev = this.providerTokens.get(key);

      this.providerTokens.set(key, {
        account_id: accountId,
        issuer,
        encrypted_access_token: encAccess,
        encrypted_refresh_token:
          encRefresh ?? prev?.encrypted_refresh_token ?? null,
        expires_at: expiresAt,
        updated_at: updatedAt,
      });

      return [] as T[];
    }

    if (
      sql.startsWith(
        'select issuer, encrypted_access_token, encrypted_refresh_token, expires_at::text from provider_tokens',
      )
    ) {
      const row = this.providerTokens.get(`${params[0]}\0${params[1]}`);

      return (
        row
          ? [
              {
                issuer: row.issuer,
                encrypted_access_token: row.encrypted_access_token,
                encrypted_refresh_token: row.encrypted_refresh_token,
                expires_at: String(row.expires_at),
              },
            ]
          : []
      ) as T[];
    }

    throw new Error(`Unexpected query in FakeDirectorySql: ${text}`);
  }
}

const s256 = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');

test('readConfig parses N8N_LOOP_DEVHUB_URL and N8N_LOOP_DEVHUB_CLIENT_ID', () => {
  const secretKey = randomBytes(32).toString('base64');
  const cfg = readConfig({
    N8N_LOOP_SECRET_KEY: secretKey,
    N8N_LOOP_DEVHUB_URL: 'https://devhub.services.n8n.cloud///',
    N8N_LOOP_DEVHUB_CLIENT_ID: 'loop-cloud-client',
  });

  assert.deepEqual(cfg.devhub, {
    url: 'https://devhub.services.n8n.cloud',
    clientId: 'loop-cloud-client',
  });

  assert.throws(
    () =>
      readConfig({
        N8N_LOOP_SECRET_KEY: secretKey,
        N8N_LOOP_DEVHUB_URL: 'https://devhub.services.n8n.cloud',
      }),
    /N8N_LOOP_DEVHUB_CLIENT_ID/,
  );

  assert.throws(
    () =>
      readConfig({
        N8N_LOOP_SECRET_KEY: secretKey,
        N8N_LOOP_DEVHUB_CLIENT_ID: 'loop-cloud-client',
      }),
    /N8N_LOOP_DEVHUB_URL/,
  );
});

test('SignIn DevHub OAuth 2.1 + PKCE start, token exchange, and /api/whoami parsing', async () => {
  const clock = 1_700_000_000_000;
  let capturedTokenBody: URLSearchParams | undefined;
  let capturedAuthHeader: string | undefined;

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);

    if (url === 'https://devhub.services.n8n.cloud/api/oauth/token') {
      assert.equal(init?.method, 'POST');
      capturedTokenBody = new URLSearchParams(String(init?.body ?? ''));

      return new Response(
        JSON.stringify({
          access_token: 'devhub_oat_access_123',
          refresh_token: 'devhub_ort_refresh_456',
          expires_in: 1800,
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    }

    if (url === 'https://devhub.services.n8n.cloud/api/whoami') {
      capturedAuthHeader =
        new Headers(init?.headers).get('authorization') ?? '';

      return new Response(
        JSON.stringify({
          session: {
            user: {
              id: 'usr_99',
              email: 'Alice@n8n.io',
              name: 'Alice Dev',
              emailVerified: true,
            },
          },
          authMethod: 'oauth',
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const gate = new SignIn(
    {
      publicUrl: 'https://loop.n8n.cloud',
      devhub: {
        url: 'https://devhub.services.n8n.cloud/',
        clientId: 'loop-client-id',
      },
      google: {clientId: 'g-id', clientSecret: 'g-secret'},
    },
    () => clock,
    mockFetch,
  );

  // DevHub takes precedence over Google when both are configured.
  assert.equal(gate.provider, 'devhub');

  const clientVerifier = randomBytes(32).toString('base64url');
  const clientChallenge = s256(clientVerifier);
  const started = gate.start({
    redirect: '/',
    challenge: clientChallenge,
    device: 'Desktop',
  });

  assert.ok('location' in started);
  const authUrl = new URL(started.location);
  assert.equal(authUrl.origin, 'https://devhub.services.n8n.cloud');
  assert.equal(authUrl.pathname, '/oauth/authorize');
  assert.equal(authUrl.searchParams.get('client_id'), 'loop-client-id');
  assert.equal(
    authUrl.searchParams.get('redirect_uri'),
    'https://loop.n8n.cloud/auth/devhub/callback',
  );

  assert.equal(authUrl.searchParams.get('response_type'), 'code');
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(
    authUrl.searchParams.get('resource'),
    'https://devhub.services.n8n.cloud/api/mcp',
  );

  assert.equal(authUrl.searchParams.get('scope'), 'mcp identity');

  const state = authUrl.searchParams.get('state')!;
  const sentChallenge = authUrl.searchParams.get('code_challenge')!;
  assert.ok(state.length > 10);
  assert.match(sentChallenge, /^[A-Za-z0-9_-]{43}$/);

  // Local sign-in is rejected while DevHub is active.
  assert.throws(() => gate.local(state, 'a@n8n.io', 'A'), SignInError);

  const callbackResult = await gate.devhub(state, 'devhub-auth-code-777');
  assert.ok(capturedTokenBody);
  assert.equal(capturedTokenBody.get('grant_type'), 'authorization_code');
  assert.equal(capturedTokenBody.get('code'), 'devhub-auth-code-777');
  assert.equal(capturedTokenBody.get('client_id'), 'loop-client-id');
  assert.equal(
    capturedTokenBody.get('redirect_uri'),
    'https://loop.n8n.cloud/auth/devhub/callback',
  );

  // Server PKCE verifier sent to DevHub matches the S256 challenge sent in /oauth/authorize.
  const sentVerifier = capturedTokenBody.get('code_verifier')!;
  assert.equal(s256(sentVerifier), sentChallenge);
  assert.equal(capturedAuthHeader, 'Bearer devhub_oat_access_123');

  assert.deepEqual(callbackResult.login, {
    issuer: 'https://devhub.services.n8n.cloud',
    subject: 'usr_99',
    email: 'alice@n8n.io',
    name: 'Alice Dev',
    emailVerified: true,
  });

  assert.deepEqual(callbackResult.tokens, {
    issuer: 'https://devhub.services.n8n.cloud',
    accessToken: 'devhub_oat_access_123',
    refreshToken: 'devhub_ort_refresh_456',
    expiresAt: clock + 1800 * 1000,
  });

  const loopCode = new URL(
    callbackResult.location,
    'https://loop.n8n.cloud',
  ).searchParams.get('code')!;

  const redeemed = gate.redeem(loopCode, clientVerifier);
  assert.equal(redeemed.device, 'Desktop');
  assert.deepEqual(redeemed.login, callbackResult.login);
  assert.deepEqual(redeemed.providerTokens, callbackResult.tokens);
});

test('SignIn DevHub falls back to /api/identity/me when /api/whoami is unavailable', async () => {
  const mockFetch: typeof globalThis.fetch = async input => {
    const url = String(input);

    if (url.endsWith('/api/oauth/token')) {
      return new Response(
        JSON.stringify({access_token: 'devhub_oat_tok', expires_in: 600}),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    }

    if (url.endsWith('/api/whoami')) {
      return new Response('Not found', {status: 404});
    }

    if (url.endsWith('/api/identity/me')) {
      return new Response(
        JSON.stringify({
          user: {id: 'dh-u-2', email: 'Bob@n8n.io', displayName: 'Bob Builder'},
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    }

    throw new Error(`Unexpected URL: ${url}`);
  };

  const gate = new SignIn(
    {
      publicUrl: 'https://loop.n8n.cloud',
      devhub: {url: 'https://devhub.services.n8n.cloud', clientId: 'cid'},
    },
    () => 1_700_000_000_000,
    mockFetch,
  );

  const challenge = s256(randomBytes(32).toString('base64url'));
  const started = gate.start({redirect: '/', challenge, device: 'Browser'});
  assert.ok('location' in started);
  const state = new URL(started.location).searchParams.get('state')!;
  const result = await gate.devhub(state, 'code-2');

  assert.equal(result.login.subject, 'dh-u-2');
  assert.equal(result.login.emailVerified, false);
  assert.equal(result.login.email, 'bob@n8n.io');
  assert.equal(result.login.name, 'Bob Builder');
});

test('AccountDirectory links DevHub login to existing Google account by verified email without duplicating accounts', async () => {
  const sql = new FakeDirectorySql();
  const cipher = new KeyCipher(randomBytes(32).toString('base64'));
  let clock = 1000;
  const directory = await AccountDirectory.open(sql, {
    now: () => clock,
    cipher,
  });

  // Existing Google user signs in first.
  const googleAccount = await directory.signIn({
    issuer: 'https://accounts.google.com',
    subject: 'google-sub-123',
    email: 'alice@n8n.io',
    name: 'Alice Google',
    emailVerified: true,
  });

  assert.equal(sql.accounts.size, 1);

  // Same user signs in later via DevHub with different issuer/subject and mixed-case email.
  clock += 5000;
  const devhubAccount = await directory.signIn({
    issuer: 'https://devhub.services.n8n.cloud',
    subject: 'devhub-user-456',
    email: 'Alice@N8N.io',
    name: 'Alice DevHub',
    emailVerified: true,
  });

  assert.equal(devhubAccount.id, googleAccount.id);
  assert.equal(devhubAccount.email, 'alice@n8n.io');
  assert.equal(devhubAccount.name, 'Alice DevHub');
  assert.equal(sql.accounts.size, 1);
  assert.equal(sql.logins.size, 2);

  // An unverified local login with the same email must NOT link to the existing account.
  clock += 5000;
  const localAccount = await directory.signIn({
    issuer: 'local',
    subject: 'alice@n8n.io',
    email: 'alice@n8n.io',
    name: 'Local Impostor',
  });

  assert.notEqual(localAccount.id, googleAccount.id);
  assert.equal(sql.accounts.size, 2);
});

test('AccountDirectory encrypts provider_tokens at rest and rotates tokens on refresh', async () => {
  const sql = new FakeDirectorySql();
  const cipher = new KeyCipher(randomBytes(32).toString('base64'));
  let clock = 1_700_000_000_000;
  const directory = await AccountDirectory.open(sql, {
    now: () => clock,
    cipher,
  });

  const acc = await directory.signIn({
    issuer: 'https://devhub.services.n8n.cloud',
    subject: 'dh-1',
    email: 'alice@n8n.io',
    name: 'Alice',
    emailVerified: true,
  });

  await directory.saveProviderTokens(acc.id, {
    issuer: 'https://devhub.services.n8n.cloud',
    accessToken: 'devhub_oat_initial',
    refreshToken: 'devhub_ort_initial',
    expiresAt: clock + 300_000,
  });

  // Verify values stored in DB are encrypted with KeyCipher (k1:...) and not plaintext.
  const storedRow = sql.providerTokens.get(
    `${acc.id}\0https://devhub.services.n8n.cloud`,
  )!;

  assert.ok(storedRow.encrypted_access_token.startsWith('k1:'));
  assert.ok(storedRow.encrypted_refresh_token?.startsWith('k1:'));
  assert.ok(!storedRow.encrypted_access_token.includes('devhub_oat_initial'));
  assert.ok(!storedRow.encrypted_refresh_token?.includes('devhub_ort_initial'));

  let refreshCalls = 0;
  let capturedRefreshBody: URLSearchParams | undefined;

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    refreshCalls += 1;
    assert.equal(
      String(input),
      'https://devhub.services.n8n.cloud/api/oauth/token',
    );

    capturedRefreshBody = new URLSearchParams(String(init?.body ?? ''));

    return new Response(
      JSON.stringify({
        access_token: 'devhub_oat_rotated',
        refresh_token: 'devhub_ort_rotated',
        expires_in: 3600,
      }),
      {status: 200, headers: {'content-type': 'application/json'}},
    );
  };

  // Still valid -> no refresh call.
  const valid = await directory.getValidProviderToken(acc.id, {
    issuer: 'https://devhub.services.n8n.cloud',
    tokenUrl: 'https://devhub.services.n8n.cloud/api/oauth/token',
    clientId: 'loop-client-id',
    fetch: mockFetch,
  });

  assert.equal(refreshCalls, 0);
  assert.equal(valid?.accessToken, 'devhub_oat_initial');

  // Advance clock past expiry -> refreshes and rotates stored tokens.
  clock += 300_000;
  const refreshed = await directory.getValidProviderToken(acc.id, {
    issuer: 'https://devhub.services.n8n.cloud',
    tokenUrl: 'https://devhub.services.n8n.cloud/api/oauth/token',
    clientId: 'loop-client-id',
    fetch: mockFetch,
  });

  assert.equal(refreshCalls, 1);
  assert.equal(capturedRefreshBody?.get('grant_type'), 'refresh_token');
  assert.equal(capturedRefreshBody?.get('refresh_token'), 'devhub_ort_initial');
  assert.equal(capturedRefreshBody?.get('client_id'), 'loop-client-id');
  assert.equal(refreshed?.accessToken, 'devhub_oat_rotated');
  assert.equal(refreshed?.refreshToken, 'devhub_ort_rotated');
  assert.equal(refreshed?.expiresAt, clock + 3600 * 1000);

  // Subsequent read returns the persisted rotated tokens.
  const reloaded = await directory.getProviderTokens(
    acc.id,
    'https://devhub.services.n8n.cloud',
  );

  assert.deepEqual(reloaded, refreshed);
});

test('accountGate serves /api/capabilities=devhub, /auth/devhub/callback, and persists provider tokens on /auth/token', async () => {
  const sql = new FakeDirectorySql();
  const cipher = new KeyCipher(randomBytes(32).toString('base64'));
  const directory = await AccountDirectory.open(sql, {cipher});

  const mockFetch: typeof globalThis.fetch = async input => {
    const url = String(input);

    if (url.endsWith('/api/oauth/token')) {
      return new Response(
        JSON.stringify({
          access_token: 'devhub_oat_e2e',
          refresh_token: 'devhub_ort_e2e',
          expires_in: 900,
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    }

    if (url.endsWith('/api/whoami')) {
      return new Response(
        JSON.stringify({
          session: {
            user: {id: 'dh-e2e', email: 'e2e@n8n.io', name: 'E2E User'},
          },
          authMethod: 'oauth',
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    }

    throw new Error(`Unexpected URL: ${url}`);
  };

  const signIn = new SignIn(
    {
      publicUrl: 'http://127.0.0.1:4317',
      devhub: {url: 'https://devhub.services.n8n.cloud', clientId: 'loop-e2e'},
    },
    Date.now,
    mockFetch,
  );

  const http = createHttpServer({
    gate: accountGate(directory, {} as AccountHosts, signIn),
  });

  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

  try {
    const capsRes = await fetch(`${base}/api/capabilities`);
    assert.equal(capsRes.status, 200);
    const caps = (await capsRes.json()) as {signIn?: string};
    assert.equal(caps.signIn, 'devhub');

    const verifier = randomBytes(32).toString('base64url');
    const challenge = s256(verifier);
    const startRes = await fetch(
      `${base}/auth/start?${new URLSearchParams({redirect: '/', challenge, device: 'Web'})}`,
      {redirect: 'manual'},
    );

    assert.equal(startRes.status, 302);
    const devhubAuth = new URL(startRes.headers.get('location')!);
    const state = devhubAuth.searchParams.get('state')!;

    const cbRes = await fetch(
      `${base}/auth/devhub/callback?${new URLSearchParams({state, code: 'dh-code-1'})}`,
      {redirect: 'manual'},
    );

    assert.equal(cbRes.status, 302);
    const loopCode = new URL(
      cbRes.headers.get('location')!,
      base,
    ).searchParams.get('code')!;

    const tokenRes = await fetch(`${base}/auth/token`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({code: loopCode, verifier}),
    });

    assert.equal(tokenRes.status, 200);
    const tokenBody = (await tokenRes.json()) as {
      token: string;
      account: {id: string; email: string};
    };

    assert.equal(tokenBody.account.email, 'e2e@n8n.io');

    const saved = await directory.getProviderTokens(
      tokenBody.account.id,
      'https://devhub.services.n8n.cloud',
    );

    assert.equal(saved?.accessToken, 'devhub_oat_e2e');
    assert.equal(saved?.refreshToken, 'devhub_ort_e2e');
  } finally {
    http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
  }
});
