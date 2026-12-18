import {createHash, randomBytes} from 'node:crypto';

import type {Login, ProviderTokens} from './accounts';

/** How long a started sign-in, or a code waiting to be traded for a session, stays good. */
const PENDING_MS = 10 * 60 * 1000;
const CODE_MS = 60 * 1000;
/** Cap on concurrent in-flight sign-in attempts to bound memory use. */
const MAX_PENDING = 500;

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

export type SignInProvider = 'devhub' | 'google' | 'local';

/** Where sign-in happens: DevHub or Google when configured, otherwise a local stand-in that asks for a name and email. */
export interface SignInConfig {
  /** This server as the browser reaches it, e.g. `http://localhost:4317`: the provider sends people back here. */
  publicUrl: string;
  devhub?: {url: string; clientId: string};
  google?: {clientId: string; clientSecret: string};
  /** Optional list of allowed email domains (e.g. `['n8n.io']`). */
  allowedDomains?: string[];
  /** Optional list of allowed exact email addresses (e.g. `['alice@example.com']`). */
  allowedEmails?: string[];
}

interface Pending {
  /** Where the client wants the one-time code: a path on this server (web) or a loopback address (desktop). */
  redirect: string;
  /** The client's PKCE challenge: only whoever started the sign-in can trade the code. */
  challenge: string;
  device: string;
  /** Our own PKCE verifier and nonce with Google. */
  verifier: string;
  nonce: string;
  expiresAt: number;
}

interface Issued {
  login: Login;
  challenge: string;
  device: string;
  expiresAt: number;
  providerTokens?: ProviderTokens;
}

const base64url = (b: Buffer) => b.toString('base64url');
const s256 = (verifier: string) =>
  base64url(createHash('sha256').update(verifier).digest());

/** Where a client may ask to be sent back: this server's own pages, or a port on the same computer (desktop). */
export function allowedRedirect(redirect: string): boolean {
  if (redirect.startsWith('/') && !redirect.startsWith('//')) return true;

  try {
    const url = new URL(redirect);

    return (
      url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    c =>
      ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[
        c
      ]!,
  );

export class SignInError extends Error {}

function extractDevHubIdentity(
  raw: unknown,
):
  | {id: string; email: string; name: string; emailVerified: boolean}
  | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const top = raw as Record<string, unknown>;
  const candidates: Record<string, unknown>[] = [];

  if (top.session && typeof top.session === 'object') {
    const session = top.session as Record<string, unknown>;

    if (session.user && typeof session.user === 'object') {
      candidates.push(session.user as Record<string, unknown>);
    }
  }

  if (top.user && typeof top.user === 'object') {
    candidates.push(top.user as Record<string, unknown>);
  }

  if (top.data && typeof top.data === 'object') {
    candidates.push(top.data as Record<string, unknown>);
  }

  candidates.push(top);

  for (const obj of candidates) {
    const rawId = obj.id ?? obj.sub ?? obj.userId;
    const id =
      typeof rawId === 'string'
        ? rawId.trim()
        : typeof rawId === 'number'
          ? String(rawId)
          : '';

    const rawEmail = obj.email;
    const email =
      typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';

    if (!id || !email) continue;

    const rawName = obj.name ?? obj.displayName ?? obj.fullName;
    const name =
      typeof rawName === 'string' && rawName.trim() ? rawName.trim() : email;

    const emailVerified =
      obj.emailVerified === true || obj.email_verified === true;

    return {id, email, name, emailVerified};
  }

  return undefined;
}

/**
 * Signing in, the same way for every client: it opens `/auth/start` with a PKCE challenge and where to come back to;
 * the provider vouches for who it is; the client gets a one-time code back and trades it, with its verifier, for a
 * session at `/auth/token`. Google's answer comes straight from its token endpoint over TLS, which OpenID Connect
 * accepts in place of checking the ID token's signature.
 */
export class SignIn {
  private pending = new Map<string, Pending>();
  private issued = new Map<string, Issued>();

  constructor(
    private readonly config: SignInConfig,
    private readonly now: () => number = Date.now,
    private readonly fetchFn: typeof globalThis.fetch = globalThis.fetch,
  ) {}

  get provider(): SignInProvider {
    if (this.config.devhub) return 'devhub';
    if (this.config.google) return 'google';

    return 'local';
  }

  /** Starts a sign-in: the URL to send the browser to, or the page to show for the local stand-in. */
  start(params: {
    redirect: string;
    challenge: string;
    device: string;
  }): {location: string} | {page: string} {
    if (!allowedRedirect(params.redirect))
      throw new SignInError('That redirect is not allowed.');
    if (!/^[A-Za-z0-9_-]{43}$/.test(params.challenge))
      throw new SignInError('Expected an S256 PKCE challenge.');
    this.sweep();

    const state = base64url(randomBytes(24));
    const pending: Pending = {
      ...params,
      verifier: base64url(randomBytes(32)),
      nonce: base64url(randomBytes(16)),
      expiresAt: this.now() + PENDING_MS,
    };

    this.pending.set(state, pending);

    while (this.pending.size > MAX_PENDING) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }

    const devhub = this.config.devhub;

    if (devhub) {
      const devhubUrl = devhub.url.replace(/\/+$/, '');
      const url = new URL(`${devhubUrl}/oauth/authorize`);
      url.search = new URLSearchParams({
        client_id: devhub.clientId,
        redirect_uri: this.devhubCallbackUrl(),
        response_type: 'code',
        state,
        code_challenge: s256(pending.verifier),
        code_challenge_method: 'S256',
        resource: `${devhubUrl}/api/mcp`,
        scope: 'mcp identity',
      }).toString();

      return {location: url.toString()};
    }

    const google = this.config.google;
    if (!google) return {page: this.localPage(state)};

    const url = new URL(GOOGLE_AUTH);
    const query: Record<string, string> = {
      client_id: google.clientId,
      redirect_uri: this.callbackUrl(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce: pending.nonce,
      code_challenge: s256(pending.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    };

    if (
      this.config.allowedDomains?.length === 1 &&
      !this.config.allowedEmails?.length
    ) {
      query.hd = this.config.allowedDomains[0]!;
    }

    url.search = new URLSearchParams(query).toString();

    return {location: url.toString()};
  }

  /** The local stand-in's form came back: whoever typed an email is signed in as it. Never offered with DevHub or Google set. */
  local(state: string, email: string, name: string): string {
    if (this.config.devhub)
      throw new SignInError('Sign in with DevHub on this server.');
    if (this.config.google)
      throw new SignInError('Sign in with Google on this server.');
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(address))
      throw new SignInError('Enter an email address.');

    return this.finish(state, {
      issuer: 'local',
      subject: address,
      email: address,
      name: name.trim() || address.split('@')[0]!,
    });
  }

  /** Google sent the browser back: trade its code for who signed in, then hand the client its own code. */
  async google(state: string, code: string): Promise<string> {
    const google = this.config.google;
    if (!google) throw new SignInError('Google sign-in is not set up.');
    const pending = this.pending.get(state);
    if (!pending || pending.expiresAt < this.now())
      throw new SignInError('This sign-in expired. Start again.');

    const res = await this.fetchFn(GOOGLE_TOKEN, {
      method: 'POST',
      headers: {'content-type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        code,
        client_id: google.clientId,
        client_secret: google.clientSecret,
        redirect_uri: this.callbackUrl(),
        grant_type: 'authorization_code',
        code_verifier: pending.verifier,
      }),
    });

    const body = (await res.json()) as {id_token?: string; error?: string};
    if (!res.ok || !body.id_token)
      throw new SignInError(
        `Google refused the sign-in${body.error ? ` (${body.error})` : ''}.`,
      );

    const claims = JSON.parse(
      Buffer.from(body.id_token.split('.')[1] ?? '', 'base64url').toString(),
    ) as Record<string, unknown>;

    if (!GOOGLE_ISSUERS.includes(String(claims.iss)))
      throw new SignInError('The sign-in came from the wrong issuer.');
    if (claims.aud !== google.clientId)
      throw new SignInError('The sign-in was meant for another app.');
    if (typeof claims.exp !== 'number' || claims.exp * 1000 < this.now())
      throw new SignInError('The sign-in expired. Start again.');
    if (claims.nonce !== pending.nonce)
      throw new SignInError('The sign-in did not match. Start again.');
    if (claims.email_verified !== true || typeof claims.email !== 'string')
      throw new SignInError('Use a Google account with a verified email.');
    if (typeof claims.sub !== 'string' || claims.sub.length === 0)
      throw new SignInError('The sign-in was missing an account subject.');

    return this.finish(state, {
      issuer: 'https://accounts.google.com',
      subject: claims.sub,
      email: claims.email.toLowerCase(),
      name: typeof claims.name === 'string' ? claims.name : claims.email,
      emailVerified: true,
    });
  }

  /** DevHub sent the browser back: exchange its code with PKCE, fetch user identity, and issue a Loop code. */
  async devhub(
    state: string,
    code: string,
  ): Promise<{location: string; login: Login; tokens: ProviderTokens}> {
    const devhub = this.config.devhub;
    if (!devhub) throw new SignInError('DevHub sign-in is not set up.');
    const pending = this.pending.get(state);
    if (!pending || pending.expiresAt < this.now())
      throw new SignInError('This sign-in expired. Start again.');

    const devhubUrl = devhub.url.replace(/\/+$/, '');
    const tokenRes = await this.fetchFn(`${devhubUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {'content-type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.devhubCallbackUrl(),
        client_id: devhub.clientId,
        code_verifier: pending.verifier,
      }),
    });

    const tokenBody = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenBody.access_token) {
      const detail = tokenBody.error_description || tokenBody.error;
      throw new SignInError(
        `DevHub refused the sign-in${detail ? ` (${detail})` : ''}.`,
      );
    }

    const expiresInSec =
      typeof tokenBody.expires_in === 'number' &&
      Number.isFinite(tokenBody.expires_in)
        ? tokenBody.expires_in
        : 3600;

    const tokens: ProviderTokens = {
      issuer: devhubUrl,
      accessToken: tokenBody.access_token,
      ...(tokenBody.refresh_token
        ? {refreshToken: tokenBody.refresh_token}
        : {}),
      expiresAt: this.now() + expiresInSec * 1000,
    };

    const identity = await this.fetchDevHubIdentity(
      devhubUrl,
      tokenBody.access_token,
    );

    const login: Login = {
      issuer: devhubUrl,
      subject: identity.id,
      email: identity.email,
      name: identity.name,
      emailVerified: identity.emailVerified,
    };

    const location = this.finish(state, login, tokens);

    return {location, login, tokens};
  }

  private async fetchDevHubIdentity(
    devhubUrl: string,
    accessToken: string,
  ): Promise<{
    id: string;
    email: string;
    name: string;
    emailVerified: boolean;
  }> {
    const headers = {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json',
    };

    for (const path of ['/api/whoami', '/api/identity/me']) {
      const res = await this.fetchFn(`${devhubUrl}${path}`, {headers});
      if (!res.ok) continue;
      const body = await res.json().catch(() => undefined);
      const identity = extractDevHubIdentity(body);
      if (identity) return identity;
    }

    throw new SignInError(
      'Could not read your DevHub account identity. Try signing in again.',
    );
  }

  /** The client trades its one-time code and PKCE verifier for who signed in. Each code works once. */
  redeem(
    code: string,
    verifier: string,
  ): {login: Login; device: string; providerTokens?: ProviderTokens} {
    const issued = this.issued.get(code);
    this.issued.delete(code);
    if (!issued || issued.expiresAt < this.now())
      throw new SignInError('That sign-in code expired. Sign in again.');
    if (s256(verifier) !== issued.challenge)
      throw new SignInError('That sign-in code was not meant for this app.');

    return {
      login: issued.login,
      device: issued.device,
      ...(issued.providerTokens ? {providerTokens: issued.providerTokens} : {}),
    };
  }

  private finish(
    state: string,
    login: Login,
    providerTokens?: ProviderTokens,
  ): string {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.expiresAt < this.now())
      throw new SignInError('This sign-in expired. Start again.');

    if (!this.isEmailAllowed(login.email)) {
      throw new SignInError(
        `${login.email} is not allowed to sign in to this server.`,
      );
    }

    const code = base64url(randomBytes(24));
    this.issued.set(code, {
      login,
      challenge: pending.challenge,
      device: pending.device,
      expiresAt: this.now() + CODE_MS,
      ...(providerTokens ? {providerTokens} : {}),
    });

    const back = new URL(pending.redirect, this.config.publicUrl);
    back.searchParams.set('code', code);

    return pending.redirect.startsWith('/')
      ? back.pathname + back.search
      : back.toString();
  }

  /** Whether `email` satisfies the configured `allowedDomains` / `allowedEmails` allowlist (or no allowlist is set). */
  isEmailAllowed(email: string): boolean {
    const domains = this.config.allowedDomains;
    const emails = this.config.allowedEmails;
    if (!domains?.length && !emails?.length) return true;
    const lower = email.trim().toLowerCase();
    if (emails?.includes(lower)) return true;
    const at = lower.lastIndexOf('@');
    if (at < 0) return false;
    const domain = lower.slice(at + 1);

    return Boolean(domains?.includes(domain));
  }

  private callbackUrl(): string {
    return new URL('/auth/google/callback', this.config.publicUrl).toString();
  }

  private devhubCallbackUrl(): string {
    return new URL('/auth/devhub/callback', this.config.publicUrl).toString();
  }

  private sweep(): void {
    const at = this.now();
    for (const [k, v] of this.pending)
      if (v.expiresAt < at) this.pending.delete(k);
    for (const [k, v] of this.issued)
      if (v.expiresAt < at) this.issued.delete(k);
  }

  private localPage(state: string): string {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Sign in · n8n Loop</title>
<style>
  :root{color-scheme:light dark;font-family:system-ui,sans-serif}
  body{display:grid;place-items:center;min-height:100vh;margin:0;background:Canvas;color:CanvasText}
  form{display:grid;gap:12px;width:320px}
  input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid GrayText;background:Canvas;color:CanvasText}
  button{background:#ea4b71;border-color:#ea4b71;color:white;cursor:pointer}
  p{color:GrayText;margin:0;font-size:13px}
</style>
<form method="post" action="/auth/local">
  <h2 style="margin:0">Sign in to n8n Loop</h2>
  <p>Local test sign-in. Set GOOGLE_CLIENT_ID to use Google instead.</p>
  <input type="hidden" name="state" value="${escape(state)}">
  <input name="email" type="email" placeholder="you@example.com" required autofocus>
  <input name="name" placeholder="Your name">
  <button type="submit">Continue</button>
</form>`;
  }
}
