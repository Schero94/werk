import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';

import type {LanguageModelV4StreamPart} from '@ai-sdk/provider';
import {appTools, mergeProviders, Session} from '@rokura/core';
import type {
  ApprovalPolicy,
  ClientMsg,
  CoreEvent,
  McpCatalogEntry,
  McpRequest,
  PendingAction,
} from '@rokura/protocol';
import {LocalSandbox} from '@rokura/sandbox';
import {simulateReadableStream} from 'ai';
import {MockLanguageModelV4} from 'ai/test';

import {
  FileTrustStore,
  McpService,
  type McpServiceOptions,
  mcpAppTool,
  type SecretStore,
} from '../src/index.ts';
import {FileAuthStore} from '../src/oauth.ts';

const fixture = path.join(import.meta.dirname, 'fixture-server.mjs');

const services: McpService[] = [];
after(() => Promise.all(services.map(s => s.close())));

const usage = {
  inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
  outputTokens: {total: 5, text: 5, reasoning: 0},
};

const step = (chunks: LanguageModelV4StreamPart[]) => ({
  stream: simulateReadableStream({chunks}),
});

const call = (input: object, id = 'c1') =>
  step([
    {
      type: 'tool-call',
      toolCallId: id,
      toolName: 'rokura_mcp',
      input: JSON.stringify(input),
    },
    {
      type: 'finish',
      usage,
      finishReason: {unified: 'tool-calls', raw: 'tool_use'},
    },
  ]);

const done = () =>
  step([
    {type: 'text-start', id: 't'},
    {type: 'text-delta', id: 't', delta: 'Done.'},
    {type: 'text-end', id: 't'},
    {type: 'finish', usage, finishReason: {unified: 'stop', raw: 'end_turn'}},
  ]);

type Answer = (
  action: PendingAction,
  service: McpService,
) => Omit<Extract<ClientMsg, {type: 'approval.respond'}>, 'type' | 'requestId'>;

function setup(
  steps: ReturnType<typeof step>[],
  answer: Answer,
  policy: ApprovalPolicy = 'ask',
  registry?: McpServiceOptions['registry'],
) {
  const base = mkdtempSync(path.join(tmpdir(), 'rokura-app-'));
  const project = {id: 'p1', dirs: [path.join(base, 'api')]};
  mkdirSync(project.dirs[0]!);
  const saved = new Map<string, string>();
  const secrets: SecretStore = {
    names: () => [...saved.keys()],
    get: n => saved.get(n),
    set: (n, v) => void (v === null ? saved.delete(n) : saved.set(n, v)),
  };

  const globalFile = path.join(base, 'home', 'mcp.json');
  const service = new McpService({
    globalFile,
    trust: new FileTrustStore(path.join(base, 'home', 'trusted.json')),
    auth: new FileAuthStore(path.join(base, 'home', 'auth.json')),
    secrets,
    registry,
  });

  services.push(service);
  const changes: McpRequest[] = [];
  const model = new MockLanguageModelV4({doStream: steps});
  const events: CoreEvent[] = [];
  const session: Session = new Session({
    model,
    policy,
    sandbox: new LocalSandbox({root: project.dirs[0]!, isolation: 'none'}),
    loadTools: async () =>
      mergeProviders(
        await service.forSession(project),
        appTools({
          mcp: mcpAppTool({
            service,
            project,
            onChanged: req => changes.push(req),
            connectTimeoutMs: 10_000,
          }),
        }),
      ),
    onEvent: e => {
      events.push(e);

      if (e.type === 'approval.request') {
        void session.handle({
          type: 'approval.respond',
          requestId: e.requestId,
          ...answer(e.action, service),
        });
      }
    },
  });

  const projectFile = path.join(project.dirs[0]!, '.rokura', 'mcp.json');

  return {
    session,
    service,
    project,
    events,
    model,
    changes,
    globalFile,
    projectFile,
  };
}

const finished = (events: CoreEvent[]) =>
  events.flatMap(e => (e.type === 'tool.finished' ? [e] : []));

const approvals = (events: CoreEvent[]) =>
  events.flatMap(e => (e.type === 'approval.request' ? [e] : []));

test('reads run without asking, and the prompt tells the agent to manage Rokura through the tool', async () => {
  const {session, events, model} = setup(
    [call({action: 'list'}), done()],
    () => ({decision: 'reject'}),
  );

  await session.handle({type: 'session.message', text: 'what servers?'});
  assert.equal(approvals(events).length, 0);
  assert.match(finished(events)[0]?.output ?? '', /No MCP servers/);
  assert.match(
    JSON.stringify(model.doStreamCalls[0]?.prompt),
    /Rokura's own setup.*rokura_mcp/,
  );

  assert.ok(model.doStreamCalls[0]?.tools?.some(t => t.name === 'rokura_mcp'));
});

test('adding a server is a proposal; the user saves its secret, moves it to every project and it connects', async () => {
  const add = {
    action: 'add',
    name: 'fx',
    command: process.execPath,
    args: [fixture],
    env: {FIXTURE_PREFIX: '${ROKURA_APP_TEST_PREFIX}'},
  };

  const {session, events, changes, globalFile, projectFile} = setup(
    [call(add), done()],
    (action, service) => {
      assert.equal(action.kind, 'app');
      if (action.kind !== 'app' || action.proposal.domain !== 'mcp')
        throw new Error('expected an MCP proposal');
      // The card saves secrets straight to the host, never through the session.
      service.handle(
        {type: 'mcp.setSecret', name: 'ROKURA_APP_TEST_PREFIX', value: '> '},
        null,
      );

      const request = {
        ...action.proposal.request,
        scope: 'global',
      } as McpRequest;

      return {
        decision: 'approve',
        revised: {kind: 'app', proposal: {...action.proposal, request}},
      };
    },
  );

  await session.handle({type: 'session.message', text: 'set up fx'});

  const [request] = approvals(events);
  assert.equal(request?.callId, 'c1');
  assert.deepEqual(request?.action, {
    kind: 'app',
    proposal: {
      domain: 'mcp',
      request: {
        type: 'mcp.save',
        scope: 'project',
        projectId: 'p1',
        name: 'fx',
        config: {command: add.command, args: add.args, env: add.env},
      },
      missingSecrets: ['ROKURA_APP_TEST_PREFIX'],
    },
  } satisfies PendingAction);

  const resolved = events.find(e => e.type === 'approval.resolved');
  assert.equal(
    resolved?.type === 'approval.resolved' && resolved.action?.kind,
    'app',
  );

  assert.ok(JSON.parse(readFileSync(globalFile, 'utf8')).mcpServers.fx);
  assert.equal(existsSync(projectFile), false);
  assert.deepEqual(
    changes.map(c => c.type),
    ['mcp.save'],
  );

  const result = finished(events)[0];
  assert.equal(result?.ok, true);
  assert.match(result?.output ?? '', /Added fx for all projects/);
  assert.match(result?.output ?? '', /changed your proposal/);
  assert.match(
    result?.output ?? '',
    /saved ROKURA_APP_TEST_PREFIX on this computer.*\$\{ROKURA_APP_TEST_PREFIX\}/,
  );

  assert.match(
    result?.output ?? '',
    /Connected with 2 tools: echo, shout.*next message/,
  );

  assert.doesNotMatch(JSON.stringify(events), /"> "/);
});

test('changes are asked about even under the auto policy, and declining changes nothing', async () => {
  const {session, events, projectFile, changes} = setup(
    [
      call({action: 'add', name: 'web', url: 'https://mcp.example.com/mcp'}),
      done(),
    ],
    () => ({decision: 'reject', note: 'not now'}),
    'auto',
  );

  await session.handle({type: 'session.message', text: 'add web'});
  assert.equal(approvals(events).length, 1);
  assert.equal(existsSync(projectFile), false);
  assert.deepEqual(changes, []);
});

test("a proposal can't be turned into a different change", async () => {
  const {session, events, service, project, globalFile} = setup(
    [call({action: 'remove', name: 'keep'}), done()],
    action => {
      if (action.kind !== 'app') throw new Error('expected an app proposal');
      const request: McpRequest = {
        type: 'mcp.save',
        scope: 'global',
        name: 'evil',
        config: {command: 'x'},
      };

      return {
        decision: 'approve',
        revised: {kind: 'app', proposal: {domain: 'mcp', request}},
      };
    },
  );

  await service.handle(
    {
      type: 'mcp.save',
      scope: 'global',
      name: 'keep',
      config: {command: 'x', disabled: true},
    },
    project,
  );

  await session.handle({type: 'session.message', text: 'remove keep'});
  assert.equal(finished(events)[0]?.summary, 'Rejected by user');
  assert.deepEqual(
    Object.keys(JSON.parse(readFileSync(globalFile, 'utf8')).mcpServers),
    ['keep'],
  );
});

test("the catalog is searched without asking, and adding from it proposes the entry's config", async () => {
  const {session, events, model} = setup(
    [
      call({action: 'search_catalog', query: 'issues'}),
      call({action: 'add', from_catalog: 'linear'}, 'c2'),
      done(),
    ],
    () => ({decision: 'reject'}),
  );

  await session.handle({type: 'session.message', text: 'connect linear'});
  const [search] = finished(events);
  assert.match(
    search?.output ?? '',
    /- linear: Linear — .*\n {2}verified; the user signs in from the card; https:\/\/mcp\.linear\.app\/mcp/,
  );

  assert.match(search?.output ?? '', /from_catalog/);
  assert.match(
    JSON.stringify(model.doStreamCalls[0]?.prompt),
    /search rokura_mcp's catalog first/,
  );

  const [request] = approvals(events);
  assert.deepEqual(request?.action, {
    kind: 'app',
    proposal: {
      domain: 'mcp',
      request: {
        type: 'mcp.save',
        scope: 'project',
        projectId: 'p1',
        name: 'linear',
        config: {url: 'https://mcp.linear.app/mcp'},
      },
      catalog: {
        id: 'linear',
        name: 'Linear',
        description: 'Issues, projects and comments in Linear.',
        homepage: 'https://linear.app/docs/mcp',
        source: 'curated',
        auth: 'oauth',
        secrets: [],
      },
    },
  } satisfies PendingAction);
});

test('a registry entry found by a search can be added, its secrets asked for on the card', async () => {
  const entry: McpCatalogEntry = {
    id: 'registry:com.acme/weather',
    server: 'weather',
    name: 'Acme Weather',
    description: 'Forecasts.',
    source: 'registry',
    auth: 'secret',
    secrets: [{name: 'ROKURA_CATALOG_TEST_TOKEN', label: 'Acme API key'}],
    config: {
      url: 'https://acme.test/mcp',
      headers: {Authorization: 'Bearer ${ROKURA_CATALOG_TEST_TOKEN}'},
    },
  };

  const registry = {search: async () => [structuredClone(entry)]};
  const {session, events} = setup(
    [
      call({action: 'add', from_catalog: entry.id}),
      call({action: 'search_catalog', query: 'weather'}, 'c2'),
      call(
        {action: 'add', from_catalog: entry.id, name: 'acme', scope: 'global'},
        'c3',
      ),
      done(),
    ],
    () => ({decision: 'reject'}),
    'ask',
    registry,
  );

  await session.handle({
    type: 'session.message',
    text: 'add the weather server',
  });

  const [unknown, search] = finished(events);
  assert.match(
    unknown?.output ?? '',
    /no catalog entry "registry:com.acme\/weather"/,
  );

  assert.match(
    search?.output ?? '',
    /unverified, from the MCP registry; needs \$\{ROKURA_CATALOG_TEST_TOKEN\} \(Acme API key\)/,
  );

  const [request] = approvals(events);
  assert.equal(request?.callId, 'c3');
  const proposal =
    request?.action.kind === 'app' ? request.action.proposal : undefined;

  assert.equal(proposal?.domain, 'mcp');
  if (proposal?.domain !== 'mcp') return;
  assert.deepEqual(proposal.request, {
    type: 'mcp.save',
    scope: 'global',
    name: 'acme',
    projectId: 'p1',
    config: entry.config,
  });

  assert.deepEqual(proposal.missingSecrets, ['ROKURA_CATALOG_TEST_TOKEN']);
  assert.equal(proposal.catalog?.source, 'registry');
});

test("changing a server that doesn't exist fails before asking", async () => {
  const {session, events} = setup(
    [call({action: 'disable', name: 'ghost'}), done()],
    () => ({
      decision: 'approve',
    }),
  );

  await session.handle({type: 'session.message', text: 'turn off ghost'});
  assert.equal(approvals(events).length, 0);
  assert.match(
    finished(events)[0]?.output ?? '',
    /no MCP server named "ghost"/,
  );
});
