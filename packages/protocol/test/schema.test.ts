import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  AdapterId,
  APP_TOOLS,
  AppProposal,
  ClientMsg,
  clipDisplayText,
  CoreEvent,
  describeProposal,
  displayText,
  McpCatalog,
  McpCatalogEntry,
  mcpCatalogInfo,
  mcpSecretRefs,
  PendingAction,
  toolCallSubject,
} from '../src/index.ts';

test('client messages round-trip and reject empty text', () => {
  const message = ClientMsg.parse({type: 'session.message', text: 'hello'});
  assert.deepEqual(
    ClientMsg.parse(JSON.parse(JSON.stringify(message))),
    message,
  );

  const approval = ClientMsg.parse({
    type: 'approval.respond',
    requestId: 'req-1',
    decision: 'approve',
    note: 'looks fine',
  });

  assert.equal(approval.type, 'approval.respond');
  assert.deepEqual(ClientMsg.parse({type: 'session.cancel'}), {
    type: 'session.cancel',
  });

  assert.equal(
    ClientMsg.safeParse({type: 'session.message', text: ''}).success,
    false,
  );

  assert.equal(ClientMsg.safeParse({type: 'unknown'}).success, false);
});

test("a message may be only attachments, whose ids can't name another path", () => {
  const file = {id: '3f2a.png', name: 'a.png', mediaType: 'image/png', size: 3};
  assert.ok(
    ClientMsg.safeParse({
      type: 'session.message',
      text: '',
      attachments: [file],
    }).success,
  );

  assert.equal(
    ClientMsg.safeParse({type: 'session.message', text: ' ', attachments: []})
      .success,
    false,
  );

  for (const id of ['../x', 'a/b', '', 'x.toolongextension']) {
    const msg = {
      type: 'session.message',
      text: 'hi',
      attachments: [{...file, id}],
    };

    assert.equal(ClientMsg.safeParse(msg).success, false, id);
  }
});

test('core events round-trip with their session stamp', () => {
  const event = CoreEvent.parse({
    sessionId: 's1',
    seq: 2,
    type: 'tool.finished',
    callId: 'call-1',
    ok: true,
    summary: 'Wrote hello.txt',
    output: 'Wrote hello.txt.',
  });

  assert.deepEqual(CoreEvent.parse(JSON.parse(JSON.stringify(event))), event);
  assert.equal(
    CoreEvent.safeParse({sessionId: 's1', seq: -1, type: 'session.cancel'})
      .success,
    false,
  );
});

test('pending actions keep exec and write apart', () => {
  assert.equal(
    PendingAction.parse({kind: 'exec', command: 'pnpm test'}).kind,
    'exec',
  );

  const write = PendingAction.parse({
    kind: 'write',
    path: 'src/main.ts',
    preview: '+ const x = 1;',
  });

  assert.equal(write.kind, 'write');
  assert.equal(
    PendingAction.safeParse({kind: 'write', path: 'src/main.ts'}).success,
    false,
  );
});

test("app proposals carry a domain's own request, and approvals may carry the user's revision", () => {
  const action = {
    kind: 'app',
    proposal: {
      domain: 'mcp',
      request: {
        type: 'mcp.save',
        name: 'langsmith',
        config: {command: 'uvx'},
      },
      missingSecrets: ['LANGSMITH_API_KEY'],
    },
  };

  assert.deepEqual(PendingAction.parse(action), action);
  assert.equal(
    PendingAction.safeParse({
      kind: 'app',
      proposal: {domain: 'nope', request: {}},
    }).success,
    false,
  );

  const bad = {
    ...action,
    proposal: {...action.proposal, request: {type: 'mcp.save', name: 'x'}},
  };

  assert.equal(PendingAction.safeParse(bad).success, false);

  const answer = {
    type: 'approval.respond',
    requestId: 'r',
    decision: 'approve',
    revised: action,
  };

  assert.deepEqual(ClientMsg.parse(answer), answer);
  assert.equal(
    ClientMsg.safeParse({...answer, revised: {kind: 'app'}}).success,
    false,
  );

  assert.equal(APP_TOOLS.mcp, 'loop_mcp');
});

test('settings proposals never carry an API key; clients send keys straight to the host', () => {
  const credential = {name: 'OpenAI', providerId: 'openai'};
  const proposal = {
    domain: 'settings',
    request: {type: 'settings.addCredential', credential},
    subject: 'OpenAI',
  };

  assert.deepEqual(PendingAction.parse({kind: 'app', proposal}), {
    kind: 'app',
    proposal,
  });

  assert.equal(
    describeProposal(AppProposal.parse(proposal)),
    'Save an API key for OpenAI',
  );

  const withKey = {
    ...proposal,
    request: {...proposal.request, credential: {...credential, apiKey: 'sk-x'}},
  };

  assert.equal(
    PendingAction.safeParse({kind: 'app', proposal: withKey}).success,
    false,
  );

  const answer = {
    type: 'approval.respond',
    requestId: 'r',
    decision: 'approve',
  };

  assert.equal(
    ClientMsg.safeParse({...answer, revised: {kind: 'app', proposal: withKey}})
      .success,
    false,
  );

  const replaced = {
    type: 'settings.updateCredential',
    credentialId: 'c1',
    update: {apiKey: 'sk-x'},
  };

  assert.equal(
    PendingAction.safeParse({
      kind: 'app',
      proposal: {domain: 'settings', request: replaced},
    }).success,
    false,
  );

  const select = {
    domain: 'settings',
    request: {type: 'settings.selectModel', modelId: 'a/b', effort: 'max'},
    subject: 'Claude Opus 4.5',
  };

  assert.equal(
    describeProposal(AppProposal.parse(select)),
    'Switch to Claude Opus 4.5 (max effort)',
  );

  assert.equal(APP_TOOLS.settings, 'loop_settings');
});

test('secret references are found in every part of a server config', () => {
  assert.deepEqual(
    mcpSecretRefs({
      command: 'run',
      args: ['--token=${TOKEN}', '${TOKEN}'],
      env: {A: '${A_KEY}', B: 'plain'},
      headers: {Authorization: 'Bearer ${API_KEY}'},
    }),
    ['TOKEN', 'A_KEY', 'API_KEY'],
  );

  assert.deepEqual(mcpSecretRefs({url: 'https://x/${bad-name}'}), []);
});

test('catalog entries describe exactly the secrets their config needs, and proposals carry them without the config', () => {
  const entry = {
    id: 'github',
    server: 'github',
    name: 'GitHub',
    description: 'Repositories.',
    homepage: 'https://github.com/github/github-mcp-server',
    source: 'curated',
    auth: 'secret',
    secrets: [
      {
        name: 'GH_TOKEN',
        label: 'GitHub token',
        help: 'https://github.com/settings/tokens',
      },
    ],
    config: {
      url: 'https://api.githubcopilot.com/mcp/',
      headers: {Authorization: 'Bearer ${GH_TOKEN}'},
    },
  } as const;

  assert.deepEqual(McpCatalogEntry.parse(entry), entry);
  assert.throws(
    () => McpCatalogEntry.parse({...entry, secrets: []}),
    /exactly the secrets/,
  );

  assert.throws(() => McpCatalogEntry.parse({...entry, server: 'not a name'}));
  assert.throws(() =>
    McpCatalogEntry.parse({
      ...entry,
      secrets: [{...entry.secrets[0], help: 'nope'}],
    }),
  );

  assert.doesNotThrow(() =>
    McpCatalog.parse({entries: [entry], registry: 'searching'}),
  );

  const proposal = {
    domain: 'mcp',
    request: {
      type: 'mcp.save',
      name: 'github',
      config: entry.config,
    },
    missingSecrets: ['GH_TOKEN'],
    catalog: mcpCatalogInfo(McpCatalogEntry.parse(entry)),
  } as const;

  assert.deepEqual(AppProposal.parse(proposal), proposal);
  assert.equal('config' in proposal.catalog, false);
});

test('adapter ids are the five supported families', () => {
  assert.deepEqual(AdapterId.options, [
    'anthropic',
    'openai',
    'google',
    'google-vertex',
    'openai-compatible',
  ]);

  assert.equal(AdapterId.safeParse('google').success, true);
  assert.equal(AdapterId.safeParse('google-vertex').success, true);
  assert.equal(AdapterId.safeParse('bedrock').success, false);
});

test('tool call subjects prefer the argument that identifies the call', () => {
  assert.equal(
    toolCallSubject({command: 'pnpm test', cwd: 'apps'}),
    'pnpm test',
  );

  assert.equal(toolCallSubject({path: 'src/main.ts'}), 'src/main.ts');
  assert.equal(toolCallSubject({pattern: 'Session'}), 'Session');
  assert.equal(toolCallSubject({glob: '**/*.ts'}), '**/*.ts');
  assert.equal(toolCallSubject({path: 12}), undefined);
  assert.equal(toolCallSubject(null), undefined);
  assert.equal(toolCallSubject('pnpm test'), undefined);
});

test('displayText trims overly long labels with an ellipsis instead of rejecting them', () => {
  const label = displayText(10, {min: 1});
  assert.equal(label.parse('short'), 'short');
  assert.equal(label.parse('exactly 10'), 'exactly 10');
  assert.equal(label.parse('longer than ten chars'), 'longer th…');
  assert.equal(label.safeParse('').success, false);

  // Never splits a surrogate pair (emoji = 2 UTF-16 code units).
  const withEmoji = `abcd🚀efgh`;
  const clipped = clipDisplayText(withEmoji, 6);
  assert.equal(clipped, 'abcd…');
});
