import type {DeviceStore} from './devices';
import type {Gate, Reached} from './http';
import {HttpError, previewCookieHeader, readJson, send} from './respond';

/** One person's server: devices pair with a code from the server's log, and all reach the same host. */
export function deviceGate(devices: DeviceStore, host: Reached): Gate {
  return {
    refusal: 'Pair this device first.',
    reach: token => (devices.authenticate(token) ? host : undefined),
    capabilities: () => ({signIn: 'pairing'}),
    async routes(req, res, path) {
      const method = req.method ?? 'GET';

      const authed = () => {
        const token = /^Bearer (.+)$/.exec(
          req.headers.authorization ?? '',
        )?.[1];

        if (!devices.authenticate(token))
          throw new HttpError(401, 'Pair this device first.');
      };

      if (method === 'POST' && path === '/api/pair') {
        const body = (await readJson(req)) as {code?: unknown; name?: unknown};
        const paired =
          typeof body.code === 'string' &&
          devices.pair(
            body.code,
            typeof body.name === 'string' ? body.name : 'Device',
          );

        if (!paired)
          throw new HttpError(403, 'That code is wrong or has expired.');
        res.setHeader('set-cookie', previewCookieHeader(req, paired.token));
        send(res, 200, paired);

        return true;
      }

      if (method === 'GET' && path === '/api/devices') {
        authed();
        send(res, 200, devices.list());

        return true;
      }

      if (method === 'POST' && path === '/api/pairings') {
        authed();
        send(res, 200, devices.newPairingCode());

        return true;
      }

      const revoke = /^\/api\/devices\/([0-9a-f]+)$/.exec(path);

      if (method === 'DELETE' && revoke) {
        authed();
        if (!devices.revoke(revoke[1]!))
          throw new HttpError(404, 'No such device.');
        send(res, 200, {ok: true});

        return true;
      }

      return false;
    },
  };
}
