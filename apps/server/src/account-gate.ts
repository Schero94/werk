import type {StorageSnapshot} from '@n8n-loop/host';

import type {AccountHosts} from './account-hosts';
import type {AccountDirectory} from './accounts';
import type {Gate} from './http';
import {
  bearer,
  HttpError,
  previewCookieHeader,
  readForm,
  readJson,
  redirect,
  send,
  sendHtml,
} from './respond';
import {type SignIn, SignInError} from './sign-in';

/**
 * Accounts: people sign in (Google, or the local stand-in), each device gets a session of its own, and each account
 * reaches its own host.
 *
 * - `GET /auth/start?redirect&challenge&device`: begins a sign-in (browser).
 * - `POST /auth/local`, `GET /auth/google/callback`: the provider's answer; sends the browser back with a code.
 * - `POST /auth/token {code, verifier}`: the client trades the code for `{token, account, session}`.
 * - `GET /api/me`, `POST /api/sign-out`, `GET /api/sessions`, `DELETE /api/sessions/:id`.
 */
export function accountGate(
  directory: AccountDirectory,
  hosts: AccountHosts,
  signIn: SignIn,
): Gate {
  const session = async (token: string | undefined) => {
    const found = await directory.authenticate(token);
    if (!found) throw new HttpError(401, 'Sign in first.');

    return found;
  };

  const failed = (err: unknown) => {
    if (err instanceof SignInError) throw new HttpError(400, err.message);
    throw err;
  };

  return {
    refusal: 'Sign in first.',
    async reach(token) {
      const found = await directory.authenticate(token);
      if (!found) return undefined;
      const {host, dispatcher, preview} = await hosts.get(found.accountId);

      return {dispatcher, events: host.events, preview};
    },
    capabilities: () => ({signIn: signIn.provider}),
    async routes(req, res, path) {
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'http://host');

      try {
        if (method === 'GET' && path === '/auth/start') {
          const started = signIn.start({
            redirect: url.searchParams.get('redirect') ?? '/',
            challenge: url.searchParams.get('challenge') ?? '',
            device: url.searchParams.get('device') ?? 'Browser',
          });

          if ('page' in started) sendHtml(res, 200, started.page);
          else redirect(res, started.location);

          return true;
        }

        if (method === 'POST' && path === '/auth/local') {
          const form = await readForm(req);
          redirect(
            res,
            signIn.local(
              form.get('state') ?? '',
              form.get('email') ?? '',
              form.get('name') ?? '',
            ),
          );

          return true;
        }

        if (method === 'GET' && path === '/auth/google/callback') {
          const error = url.searchParams.get('error');
          if (error) throw new SignInError(`Google sign-in stopped: ${error}.`);
          redirect(
            res,
            await signIn.google(
              url.searchParams.get('state') ?? '',
              url.searchParams.get('code') ?? '',
            ),
          );

          return true;
        }

        if (method === 'POST' && path === '/auth/token') {
          const body = (await readJson(req)) as {
            code?: unknown;
            verifier?: unknown;
          };

          const {login, device} = signIn.redeem(
            String(body.code ?? ''),
            String(body.verifier ?? ''),
          );

          const account = await directory.signIn(login);
          const {session: made, token} = await directory.newSession(
            account.id,
            device,
          );

          res.setHeader('set-cookie', previewCookieHeader(req, token));
          send(res, 200, {token, account, session: made});

          return true;
        }
      } catch (err) {
        failed(err);
      }

      if (method === 'GET' && path === '/api/me') {
        const found = await session(bearer(req));
        send(res, 200, {
          account: await directory.account(found.accountId),
          session: found,
        });

        return true;
      }

      if (method === 'POST' && path === '/api/sign-out') {
        const found = await session(bearer(req));
        await directory.endSession(found.accountId, found.id);
        res.setHeader('set-cookie', previewCookieHeader(req, null));
        send(res, 200, {ok: true});

        return true;
      }

      if (method === 'GET' && path === '/api/sessions') {
        const found = await session(bearer(req));
        send(res, 200, await directory.sessions(found.accountId));

        return true;
      }

      if (method === 'GET' && path === '/api/snapshot') {
        const found = await session(bearer(req));
        const snapshot = await hosts.exportSnapshot(found.accountId);
        send(res, 200, snapshot);

        return true;
      }

      if (method === 'POST' && path === '/api/snapshot') {
        const found = await session(bearer(req));
        // Snapshots can contain full thread histories; allow up to 50 MB.
        const body = (await readJson(req, 50 * 1024 * 1024)) as StorageSnapshot;

        if (
          !body ||
          body.version !== 1 ||
          typeof body.collections !== 'object' ||
          typeof body.documents !== 'object'
        ) {
          throw new HttpError(400, 'Invalid storage snapshot.');
        }

        const count = await hosts.importSnapshot(found.accountId, body);
        send(res, 200, count);

        return true;
      }

      const end = /^\/api\/sessions\/([0-9a-f]+)$/.exec(path);

      if (method === 'DELETE' && end) {
        const found = await session(bearer(req));
        if (!(await directory.endSession(found.accountId, end[1]!)))
          throw new HttpError(404, 'No such session.');
        send(res, 200, {ok: true});

        return true;
      }

      return false;
    },
  };
}
