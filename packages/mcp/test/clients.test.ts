import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';

import {
  clientAuthKey,
  importSignInFile,
  parseSignInFile,
  presetClient,
  signInClientFor,
} from '../src/clients.ts';
import {McpService} from '../src/index.ts';
import {describeRefusal} from '../src/manager.ts';
import {FileAuthStore, OAuthProvider} from '../src/oauth.ts';

const SIGN_IN_FILE = JSON.stringify({
  google: {
    client_id: 'g-id.apps.googleusercontent.com',
    client_secret: 'g-secret',
  },
  slack: {client_id: 's-id', client_secret: 's-secret'},
});

const services: McpService[] = [];
after(() => Promise.all(services.map(s => s.close())));

function setup() {
  const base = mkdtempSync(path.join(tmpdir(), 'rokura-clients-'));
  const globalFile = path.join(base, 'home', 'mcp.json');
  mkdirSync(path.dirname(globalFile), {recursive: true});
  writeFileSync(
    globalFile,
    JSON.stringify({
      mcpServers: {
        gmail: {url: 'https://gmailmcp.googleapis.com/mcp/v1'},
        drive: {url: 'https://drivemcp.googleapis.com/mcp/v1'},
        calendar: {url: 'https://calendarmcp.googleapis.com/mcp/v1'},
        slack: {url: 'https://mcp.slack.com/mcp'},
      },
    }),
  );

  const auth = new FileAuthStore(path.join(base, 'home', 'auth.json'));
  const service = new McpService({globalFile, auth});
  services.push(service);

  return {auth, service};
}

const signedIn = (service: McpService) =>
  Object.fromEntries(service.view().servers.map(s => [s.name, s.signedIn]));

test('the sign-in file holds a Google and a Slack client; a Google client download works as the Google part', () => {
  assert.deepEqual(parseSignInFile(SIGN_IN_FILE), {
    google: {
      client_id: 'g-id.apps.googleusercontent.com',
      client_secret: 'g-secret',
    },
    slack: {client_id: 's-id', client_secret: 's-secret'},
  });

  assert.deepEqual(
    parseSignInFile(
      JSON.stringify({
        installed: {
          client_id: 'd-id',
          client_secret: 'd-secret',
          project_id: 'p',
        },
      }),
    ),
    {google: {client_id: 'd-id', client_secret: 'd-secret'}},
  );

  assert.throws(() => parseSignInFile('not json'), /isn't JSON/);
  assert.throws(
    () => parseSignInFile(JSON.stringify({github: {client_id: 'x'}})),
    /no Google or Slack client/,
  );
});

test('only Google and Slack servers sign in with a client from the file', () => {
  assert.equal(
    signInClientFor('https://gmailmcp.googleapis.com/mcp/v1'),
    'google',
  );

  assert.equal(
    signInClientFor('https://docsmcp.googleapis.com/mcp/v1'),
    'google',
  );

  assert.equal(
    signInClientFor('https://sheetsmcp.googleapis.com/mcp/v1'),
    'google',
  );

  assert.equal(signInClientFor('https://mcp.slack.com/mcp'), 'slack');
  assert.equal(signInClientFor('https://mcp.linear.app/mcp'), undefined);
  assert.equal(signInClientFor('${N8N_INSTANCE_URL}/mcp'), undefined);
});

test("Google and Slack servers want the sign-in file before they'll sign in", async () => {
  const {service} = setup();
  const gmail = service.server('gmail');
  assert.equal(gmail?.client, 'google');
  assert.equal(gmail?.state, 'needs-auth');
  assert.equal(service.server('slack')?.client, 'slack');
  assert.deepEqual(service.view().clients, []);

  await assert.rejects(service.signIn('gmail'), /Import the n8n sign-in file/);

  await service.handle({type: 'mcp.importClients', file: SIGN_IN_FILE});
  assert.deepEqual(service.view().clients, ['google', 'slack']);

  await assert.rejects(
    service.handle({type: 'mcp.importClients', file: '{}'}),
    /no Google or Slack client/,
  );
});

test("Google and Slack servers don't connect before the sign-in, since Google lists its tools to anyone", async () => {
  const {service} = setup();
  await service.handle({type: 'mcp.importClients', file: SIGN_IN_FILE});
  await service.start();

  assert.deepEqual(await service.connections(['gmail', 'slack']), []);
  assert.equal(service.server('gmail')?.state, 'needs-auth');
  assert.equal(service.server('slack')?.state, 'needs-auth');
});

test('one Google sign-in covers Gmail, Drive and Calendar, and signing out of one signs out of all', async () => {
  const {auth, service} = setup();
  importSignInFile(auth, SIGN_IN_FILE);
  auth.set(
    clientAuthKey('google'),
    JSON.stringify({
      tokens: {access_token: 't', token_type: 'Bearer'},
      redirectUrl: 'http://127.0.0.1:33418/oauth/callback',
    }),
  );

  assert.deepEqual(signedIn(service), {
    gmail: true,
    drive: true,
    calendar: true,
    slack: false,
  });

  await service.handle({type: 'mcp.signOut', name: 'drive'});
  assert.deepEqual(signedIn(service), {
    gmail: false,
    drive: false,
    calendar: false,
    slack: false,
  });
});

test('a sign-in file with a new client drops the sign-in made with the old one', () => {
  const {auth} = setup();
  importSignInFile(auth, SIGN_IN_FILE);
  auth.set(
    clientAuthKey('google'),
    JSON.stringify({tokens: {access_token: 't'}}),
  );

  auth.set(
    clientAuthKey('slack'),
    JSON.stringify({tokens: {access_token: 's'}}),
  );

  // The same Slack client again keeps its sign-in.
  importSignInFile(
    auth,
    JSON.stringify({
      google: {client_id: 'new-id', client_secret: 'x'},
      slack: {client_id: 's-id', client_secret: 's-secret'},
    }),
  );

  assert.equal(auth.get(clientAuthKey('google')), undefined);
  assert.ok(auth.get(clientAuthKey('slack')));
});

test("an imported client isn't registered, and the Google sign-in asks for every service and a refresh token", () => {
  const {auth} = setup();
  importSignInFile(auth, SIGN_IN_FILE);
  const preset = presetClient(auth, 'google');
  assert.ok(preset);
  let opened: URL | undefined;
  const provider = new OAuthProvider(
    auth,
    clientAuthKey('google'),
    'http://127.0.0.1:33418/oauth/callback',
    url => {
      opened = url;
    },
    preset,
  );

  assert.equal(
    provider.clientInformation()?.client_id,
    'g-id.apps.googleusercontent.com',
  );

  provider.saveClientInformation({client_id: 'registered'});
  assert.equal(
    provider.clientInformation()?.client_id,
    'g-id.apps.googleusercontent.com',
  );

  provider.redirectToAuthorization(
    new URL(
      'https://accounts.google.com/o/oauth2/v2/auth?scope=https://mail.google.com/',
    ),
  );

  const scopes = opened?.searchParams.get('scope')?.split(' ') ?? [];
  assert.ok(scopes.includes('https://www.googleapis.com/auth/drive'));
  assert.ok(scopes.includes('https://www.googleapis.com/auth/calendar'));
  assert.ok(scopes.includes('https://www.googleapis.com/auth/gmail.modify'));
  assert.equal(opened?.searchParams.get('access_type'), 'offline');

  // A rejected client keeps its tokens: a new registration can't fix it.
  provider.saveTokens({access_token: 't', token_type: 'Bearer'});
  provider.invalidateCredentials('client');
  assert.equal(provider.tokens()?.access_token, 't');

  // Slack's servers ask for their own scopes.
  assert.deepEqual(presetClient(auth, 'slack'), {
    client: {client_id: 's-id', client_secret: 's-secret'},
  });
});

test('Google tokens are asked for without a resource, so they work for every Google server', async () => {
  const {auth} = setup();
  importSignInFile(auth, SIGN_IN_FILE);
  const google = new OAuthProvider(
    auth,
    'k',
    'r',
    undefined,
    presetClient(auth, 'google'),
  );

  const plain = new OAuthProvider(auth, 'k2', 'r');
  assert.equal(
    await google.validateResourceURL?.(
      new URL('https://gmailmcp.googleapis.com/mcp/v1'),
    ),
    undefined,
  );

  assert.equal(plain.validateResourceURL, undefined);
});

test('a refusal is told by its status and reason, not by the tool list Google sends with it', () => {
  const res = (status: number, statusText: string, auth?: string) => ({
    status,
    statusText,
    headers: new Headers(auth ? {'www-authenticate': auth} : {}),
  });

  const toolList = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    result: {tools: [{name: 'create_draft'}]},
  });

  assert.equal(
    describeRefusal(res(403, 'Forbidden'), toolList),
    'HTTP 403 Forbidden: the server refused the request without saying why',
  );

  assert.equal(
    describeRefusal(
      res(
        403,
        'Forbidden',
        'Bearer error="insufficient_scope", error_description="Gmail MCP API is disabled"',
      ),
      toolList,
    ),
    'HTTP 403 Forbidden: Gmail MCP API is disabled',
  );

  assert.equal(
    describeRefusal(
      res(400, ''),
      JSON.stringify({
        error: {code: -32600, message: 'Unsupported protocol version'},
      }),
    ),
    'HTTP 400: Unsupported protocol version',
  );
});
