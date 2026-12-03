import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';

import type {LanguageModelV4StreamPart} from '@ai-sdk/provider';
import {catalogTools, Session} from '@n8n-loop/core';
import type {CoreEvent} from '@n8n-loop/protocol';
import {LocalSandbox} from '@n8n-loop/sandbox';
import {simulateReadableStream} from 'ai';
import {MockLanguageModelV4} from 'ai/test';

import {expandConfig, readMcpFile, updateMcpFile} from '../src/config.ts';
import {iconLinks, siteOf} from '../src/icons.ts';
import {McpService, type SecretStore} from '../src/index.ts';
import {callTool} from '../src/manager.ts';
import {FileAuthStore, OAuthCallbackServer} from '../src/oauth.ts';

const fixture = path.join(import.meta.dirname, 'fixture-server.mjs');
const server = (extra: object = {}) => ({
  command: process.execPath,
  args: [fixture],
  ...extra,
});

const services: McpService[] = [];
after(() => Promise.all(services.map(s => s.close())));

function writeJson(file: string, data: unknown) {
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(file, JSON.stringify(data));
}

function setup(opts: {secrets?: SecretStore} = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'rokura-mcp-'));
  const dir = path.join(base, 'api');
  mkdirSync(dir);
  const globalFile = path.join(base, 'home', 'mcp.json');
  const service = new McpService({
    globalFile,
    auth: new FileAuthStore(path.join(base, 'home', 'auth.json')),
    secrets: opts.secrets,
  });

  services.push(service);

  return {base, dir, globalFile, service};
}

test('invalid entries are reported without hiding the valid ones', () => {
  const {globalFile} = setup();
  writeJson(globalFile, {
    mcpServers: {
      ok: {command: 'x'},
      both: {command: 'x', url: 'y'},
      'bad name': {},
    },
  });

  const file = readMcpFile(globalFile);
  assert.deepEqual(Object.keys(file.servers), ['ok']);
  assert.match(file.error ?? '', /both.*not both/);
  assert.match(file.error ?? '', /bad name/);
});

test('config and sign-in files are replaced whole, never rewritten in place', () => {
  const {base, globalFile} = setup();
  writeJson(globalFile, {other: 1, mcpServers: {}});
  const authFile = path.join(base, 'home', 'auth.json');
  const auth = new FileAuthStore(authFile);
  auth.set('a', '1');

  // A new inode means the data went to a new file renamed over the old: a crash can't leave a truncated one.
  const before = {
    config: statSync(globalFile).ino,
    auth: statSync(authFile).ino,
  };

  updateMcpFile(globalFile, servers => {
    servers.x = {command: 'x'};
  });

  auth.set('b', '2');

  assert.notEqual(statSync(globalFile).ino, before.config);
  assert.notEqual(statSync(authFile).ino, before.auth);
  assert.deepEqual(JSON.parse(readFileSync(globalFile, 'utf8')), {
    other: 1,
    mcpServers: {x: {command: 'x'}},
  });

  assert.deepEqual(JSON.parse(readFileSync(authFile, 'utf8')), {
    a: '1',
    b: '2',
  });

  // Tokens stay private; the config keeps the mode it had.
  assert.equal(statSync(authFile).mode & 0o777, 0o600);
  assert.equal(statSync(globalFile).mode & 0o777, 0o644);
  assert.deepEqual(
    readdirSync(path.join(base, 'home')).filter(f => f.endsWith('.tmp')),
    [],
  );
});

test('${NAME} values come from the lookup, and missing ones are listed', () => {
  const {config, missing} = expandConfig(
    {
      command: 'run',
      args: ['--token=${TOKEN}'],
      env: {A: '${A}'},
      headers: {X: '${NOPE}'},
    },
    name => ({TOKEN: 't', A: 'a'})[name],
  );

  assert.deepEqual(config.args, ['--token=t']);
  assert.deepEqual(config.env, {A: 'a'});
  assert.deepEqual(missing, ['NOPE']);
});

test('servers saved through the service connect, and turning one off writes the global file', async () => {
  const {dir, globalFile, service} = setup();
  // A project's own .n8n-loop/mcp.json is ignored: servers are global only.
  writeJson(path.join(dir, '.n8n-loop', 'mcp.json'), {
    mcpServers: {local: server()},
  });

  await service.handle({type: 'mcp.save', name: 'mine', config: server()});
  const toolNames = async () =>
    (await service.connections()).flatMap(c =>
      c.tools.map(t => `${c.server}/${t.name}`),
    );

  assert.deepEqual((await toolNames()).sort(), ['mine/echo', 'mine/shout']);
  assert.equal(service.view().servers[0]?.state, 'connected');

  await service.handle({type: 'mcp.setDisabled', name: 'mine', disabled: true});
  assert.equal(service.view().servers[0]?.state, 'disabled');
  assert.deepEqual(await toolNames(), []);
  assert.equal(
    JSON.parse(readFileSync(globalFile, 'utf8')).mcpServers.mine.disabled,
    true,
  );
});

test('connections for picked servers start only those servers', async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {mcpServers: {a: server(), b: server()}});

  const conns = await service.connections(['a']);
  assert.deepEqual(
    conns.map(c => c.server),
    ['a'],
  );

  const state = (n: string) => service.server(n)?.state;
  assert.equal(state('a'), 'connected');
  assert.equal(state('b'), 'idle');
});

test('saved secrets fill ${NAME} values, and a missing one is an error rather than a launch', async () => {
  const saved = new Map<string, string>();
  const secrets: SecretStore = {
    names: () => [...saved.keys()],
    get: n => saved.get(n),
    set: (n, v) => (v === null ? saved.delete(n) : saved.set(n, v)),
  };

  const {globalFile, service} = setup({secrets});
  writeJson(globalFile, {
    mcpServers: {s: server({env: {FIXTURE_PREFIX: '${ROKURA_TEST_PREFIX}'}})},
  });

  assert.match(service.view().servers[0]?.error ?? '', /ROKURA_TEST_PREFIX/);

  assert.deepEqual(await service.connections(), []);

  await service.handle({
    type: 'mcp.setSecret',
    name: 'ROKURA_TEST_PREFIX',
    value: '> ',
  });

  const [conn] = await service.connections();
  const result = await callTool(
    conn!,
    'echo',
    {text: 'hi'},
    AbortSignal.timeout(10_000),
  );

  assert.equal(result.output, '> hi');
  assert.deepEqual(service.view().secrets, ['ROKURA_TEST_PREFIX']);
});

test("a server that can't start reports why", async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {
    mcpServers: {broken: {command: 'rokura-no-such-command'}},
  });

  assert.deepEqual(await service.connections(), []);
  const status = service.view().servers[0];
  assert.equal(status?.state, 'error');
  assert.ok(status?.error);
});

test('a command that exits instead of serving MCP says so', async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {
    mcpServers: {wizard: {command: process.execPath, args: ['-e', '']}},
  });

  await service.connections();
  assert.match(
    service.view().servers[0]?.error ?? '',
    /exited without starting an MCP server/,
  );
});

test('a server that answers 401 asks for a sign-in, unless a token header was set', async () => {
  const http = createServer((_, res) =>
    res.writeHead(401, {'content-type': 'text/plain'}).end('No token provided'),
  );

  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;

  try {
    const {globalFile, service} = setup();
    writeJson(globalFile, {
      mcpServers: {
        oauth: {url},
        token: {url, headers: {Authorization: 'Bearer wrong'}},
      },
    });

    await service.connections();
    const [oauth, token] = service.view().servers;
    assert.equal(oauth?.state, 'needs-auth');
    assert.equal(oauth?.signedIn, false);
    assert.equal(token?.state, 'error');
    assert.match(token?.error ?? '', /check the Authorization header/);
    assert.match(
      (await service.forSession()).sections?.[0]?.context ?? '',
      /oauth: needs sign-in;.*loop_mcp.*sign_in/,
    );
  } finally {
    http.close();
  }
});

test('a server that lists its tools to anyone but refuses the calls asks for a sign-in', async () => {
  // Like Google's servers: initialize and tools/list work without a token, tools/call answers 401.
  const http = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const msg = JSON.parse(body || '{}') as {id?: number; method?: string};
      if (msg.id === undefined) return res.writeHead(202).end();
      if (msg.method === 'tools/call')
        return res
          .writeHead(401, {'content-type': 'application/json'})
          .end(JSON.stringify({error: 'missing credential'}));
      const result =
        msg.method === 'initialize'
          ? {
              protocolVersion: '2025-06-18',
              capabilities: {tools: {}},
              serverInfo: {name: 'g', version: '1'},
            }
          : {tools: [{name: 'list_labels', inputSchema: {type: 'object'}}]};

      res
        .writeHead(200, {'content-type': 'application/json'})
        .end(JSON.stringify({jsonrpc: '2.0', id: msg.id, result}));
    });
  });

  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;

  try {
    const {globalFile, service} = setup();
    writeJson(globalFile, {mcpServers: {mail: {url}}});
    const [conn] = await service.connections();
    assert.equal(service.server('mail')?.state, 'connected');

    const result = await callTool(
      conn!,
      'list_labels',
      {},
      new AbortController().signal,
    );

    assert.equal(result.ok, false);
    assert.match(result.output ?? '', /needs a sign-in/);
    assert.equal(service.server('mail')?.state, 'needs-auth');
  } finally {
    http.close();
  }
});

test("the sign-in callback only accepts the sign-in it's waiting for", async () => {
  const callback = new OAuthCallbackServer();
  const redirect = await callback.url();
  const code = callback.wait('expected', 5_000);
  assert.equal((await fetch(`${redirect}?state=other&code=x`)).status, 404);
  assert.match(
    await (await fetch(`${redirect}?state=expected&code=abc`)).text(),
    /Signed in/,
  );

  assert.equal(await code, 'abc');

  const denied = assert.rejects(callback.wait('again', 5_000), /access_denied/);
  await fetch(`${await callback.url()}?state=again&error=access_denied`);
  await denied;
  callback.close();
});

test("a server's logo comes from its site's best declared icon", () => {
  assert.equal(siteOf('https://mcp.posthog.com/mcp'), 'posthog.com');
  assert.equal(siteOf('https://mcp.example.co.uk/sse'), 'example.co.uk');
  assert.equal(siteOf('http://localhost:3000/mcp'), undefined);
  assert.equal(siteOf('http://127.0.0.1:8080/mcp'), undefined);
  const html = `
    <link rel="icon" href="/favicon-16.png" sizes="16x16">
    <link rel="mask-icon" href="/mask.svg">
    <link rel="icon" type="image/svg+xml" href="/favicon.svg">
    <link rel="apple-touch-icon" sizes="512x512" href="/icon-512.png">
    <link rel="apple-touch-icon" sizes="144x144" href='/icon-144.png'>`;

  assert.deepEqual(iconLinks(html, 'https://posthog.com/'), [
    'https://posthog.com/icon-144.png',
    'https://posthog.com/favicon.svg',
    'https://posthog.com/icon-512.png',
    'https://posthog.com/favicon-16.png',
  ]);
});

const usage = {
  inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
  outputTokens: {total: 5, text: 5, reasoning: 0},
};

function step(chunks: LanguageModelV4StreamPart[]) {
  return {stream: simulateReadableStream({chunks})};
}

const call = (toolName: string, input: object, id: string) =>
  step([
    {type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input)},
    {
      type: 'finish',
      usage,
      finishReason: {unified: 'tool-calls', raw: 'tool_use'},
    },
  ]);

const done = step([
  {type: 'text-start', id: 't'},
  {type: 'text-delta', id: 't', delta: 'Done.'},
  {type: 'text-end', id: 't'},
  {type: 'finish', usage, finishReason: {unified: 'stop', raw: 'end_turn'}},
]);

test("a session reaches MCP tools through call_tool and asks before running ones that aren't read-only", async () => {
  const {dir, globalFile, service} = setup();
  writeJson(globalFile, {mcpServers: {fx: server()}});
  const model = new MockLanguageModelV4({
    doStream: [
      call(
        'call_tool',
        {namespace: 'fx', tool: 'echo', arguments: {text: 'a'}},
        'c1',
      ),
      // Arguments as a JSON string, and the tool as the transcript names it, both still work.
      call(
        'call_tool',
        {namespace: 'fx', tool: 'mcp__fx__shout', arguments: '{"text":"b"}'},
        'c2',
      ),
      done,
    ],
  });

  const events: CoreEvent[] = [];
  const session: Session = new Session({
    model,
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    loadTools: () => service.forSession(),
    onEvent: e => {
      events.push(e);

      if (e.type === 'approval.request') {
        void session.handle({
          type: 'approval.respond',
          requestId: e.requestId,
          decision: 'approve',
        });
      }
    },
  });

  await session.handle({type: 'session.message', text: 'go'});

  // The MCP tools themselves stay out of the tool list; their names are in the context's catalog.
  const offered = model.doStreamCalls[0]?.tools?.map(t => t.name) ?? [];
  assert.ok(
    offered.includes('find_tools') &&
      offered.includes('call_tool') &&
      offered.includes('read_file'),
  );

  assert.ok(!offered.some(n => n.startsWith('mcp__')));
  const [system, first] = model.doStreamCalls[0]?.prompt ?? [];
  assert.doesNotMatch(JSON.stringify(system), /echo/);
  assert.match(
    JSON.stringify(first),
    /# Tool catalog\\n- fx \(MCP server: Echoes and shouts text\): echo, shout/,
  );

  const approvals = events.flatMap(e =>
    e.type === 'approval.request' ? [e.action] : [],
  );

  assert.deepEqual(approvals, [
    {kind: 'mcp', server: 'fx', tool: 'shout', input: {text: 'b'}},
  ]);

  const outputs = events.flatMap(e =>
    e.type === 'tool.finished' ? [e.output] : [],
  );

  assert.deepEqual(outputs, ['a', 'B']);
  // Clients see each call as the MCP tool it ran.
  const started = events.flatMap(e =>
    e.type === 'tool.started' ? [[e.tool, e.input]] : [],
  );

  assert.deepEqual(started, [
    ['mcp__fx__echo', {text: 'a'}],
    ['mcp__fx__shout', {text: 'b'}],
  ]);
});

test("find_tools gives schemas and the server's instructions once, and suggests names for unknown tools", async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {mcpServers: {fx: server()}});
  const tools = catalogTools((await service.forSession()).deferred ?? []);

  const ctx = {
    sandbox: null as never,
    policy: 'ask' as const,
    signal: AbortSignal.timeout(10_000),
    onOutput: () => {},
  };

  const lookup = (input: object) => tools.find_tools!.run(input, ctx);

  const first = await lookup({namespace: 'fx', tools: ['shout']});
  assert.ok(first.ok);
  assert.match(first.output, /## How to use fx\nFixture instructions\./);
  assert.match(
    first.output,
    /## shout\nShouts text\.\nInput schema: \{.*"text"/,
  );

  const second = await lookup({pattern: '^ec'});
  assert.doesNotMatch(second.output, /How to use fx/);
  assert.match(second.output, /## echo\nEchoes text back\.\n\(Read-only\.\)/);

  const missing = await lookup({namespace: 'fx', tools: ['shou']});
  assert.equal(missing.ok, false);
  assert.match(missing.output, /No tool "shou" in fx\. Did you mean: shout\?/);

  // Keywords find tools by what they do, best match first.
  const query = await lookup({query: 'repeat my text back'});
  assert.ok(query.ok);
  assert.match(query.output, /## echo\n/);
  assert.ok(
    query.output.indexOf('## echo') <
      (query.output.indexOf('## shout') + 1 || Infinity),
  );

  assert.equal((await lookup({query: 'zebra unicorn'})).ok, false);
});

test("a server without a description is summed up by its instructions' first sentence", async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {
    mcpServers: {fx: server({env: {FIXTURE_NO_DESCRIPTION: '1'}})},
  });

  const [ns] = (await service.forSession()).deferred ?? [];
  assert.equal(ns?.summary, 'MCP server: Fixture instructions');
});

test("call_tool answers a wrong call with the tool's schema, so the model can fix it in one step", async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {mcpServers: {fx: server()}});
  const tools = catalogTools((await service.forSession()).deferred ?? []);

  const ctx = {
    sandbox: null as never,
    policy: 'yolo' as const,
    signal: AbortSignal.timeout(10_000),
    onOutput: () => {},
  };

  // The server checks the input itself and refuses it.
  const wrong = await tools.call_tool!.run(
    {namespace: 'fx', tool: 'echo', arguments: {txt: 'a'}},
    ctx,
  );

  assert.equal(wrong.ok, false);
  assert.match(wrong.output, /Input schema: \{.*"text"/);
  // Arguments that aren't an object never reach it.
  const notObject = await tools.call_tool!.run(
    {namespace: 'fx', tool: 'echo', arguments: '[1]'},
    ctx,
  );

  assert.match(
    notObject.output,
    /must be an object matching echo's input schema\.\nInput schema:/,
  );
});

test("the agent is told about servers that couldn't start, so it can explain instead of searching", async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {
    mcpServers: {broken: {command: 'rokura-no-such-command'}},
  });

  const {tools, deferred, sections} = await service.forSession();
  assert.deepEqual(tools, {});
  assert.deepEqual(deferred, []);
  assert.equal(sections?.[0]?.body, undefined);
  const body = sections?.[0]?.context ?? '';
  assert.match(body, /- broken: couldn't start \(Command not found.*loop_mcp/);
});

test('sign-in errors are surfaced in view() even before a server has connected', async () => {
  const {globalFile, service} = setup();
  writeJson(globalFile, {
    mcpServers: {slack: {url: 'https://mcp.slack.com/mcp'}},
  });

  await assert.rejects(
    () => service.signIn('slack'),
    /Import the n8n sign-in file first/,
  );

  const slack = service.view().servers.find(s => s.name === 'slack');
  assert.equal(slack?.state, 'needs-auth');
  assert.match(slack?.error ?? '', /Import the n8n sign-in file first/);
});
