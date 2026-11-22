import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
import type {Automation} from '@n8n-loop/protocol/host-api/automations';
import type {
  Bot,
  BotEarlierRun,
  BotInput,
} from '@n8n-loop/protocol/host-api/bots';

import {botActivity} from '../src/bots/bot-activity.ts';
import {botGate} from '../src/bots/bot-gate.ts';
import {Bots, type StoredBot} from '../src/bots/bots.ts';
import {
  botFromAutomation,
  moveAutomationsToBots,
} from '../src/bots/move-automations.ts';
import type {OutgoingMessage} from '../src/threads/message-queue.ts';

/** Tuesday 10 March 2026, 09:00 local time. */
const NINE = new Date(2026, 2, 10, 9, 0).getTime();

const input: BotInput = {
  name: 'Mira',
  job: 'Chief of staff.',
  mcpServers: ['gmail'],
  access: {gmail: 'ask'},
  policy: 'ask',
  routines: [
    {
      prompt: 'Brief me',
      schedule: {kind: 'weekdays', time: '08:00'},
      enabled: true,
    },
  ],
};

function makeBots(now: {t: number}, flag = {on: true}) {
  const sent: {threadId: string; message: OutgoingMessage}[] = [];
  let places = 0;
  const bots = new Bots({
    dataDir: mkdtempSync(join(tmpdir(), 'bots-')),
    makePlace: () => {
      places++;

      return {projectId: `p${places}`, threadId: `t${places}`};
    },
    syncPlace: () => {},
    removePlace: () => {},
    busy: () => false,
    send: (threadId, message) => sent.push({threadId, message}),
    post: (threadId, message) => sent.push({threadId, message}),
    events: () => [],
    changed: () => {},
    on: () => flag.on,
    now: () => now.t,
  });

  return {bots, sent};
}

test('a saved bot gets a place, and its routine runs into its conversation once due', () => {
  const now = {t: NINE};
  const {bots, sent} = makeBots(now);
  const bot = bots.save(null, input);

  assert.equal(bot.threadId, 't1');
  assert.equal(bots.ofProject('p1')?.id, bot.id);
  bots.tick();
  assert.equal(sent.length, 0, 'next run is tomorrow at 08:00');

  now.t = NINE + 24 * 60 * 60_000;
  bots.tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.threadId, 't1');
  assert.deepEqual(sent[0]!.message.intent, {
    kind: 'routine',
    routineId: bot.routines[0]!.id,
  });

  bots.tick();
  assert.equal(sent.length, 1, 'claimed: not sent twice');
});

test('a busy bot keeps its due routine for a later tick; a switched-off routine never runs', () => {
  const now = {t: NINE};
  const sent: string[] = [];
  let busy = true;
  const bots = new Bots({
    dataDir: mkdtempSync(join(tmpdir(), 'bots-')),
    makePlace: () => ({projectId: 'p1', threadId: 't1'}),
    syncPlace: () => {},
    removePlace: () => {},
    busy: () => busy,
    send: threadId => sent.push(threadId),
    post: threadId => sent.push(threadId),
    events: () => [],
    changed: () => {},
    on: () => true,
    now: () => now.t,
  });

  const bot = bots.save(null, {
    ...input,
    routines: [
      ...input.routines,
      {
        prompt: 'Off',
        schedule: {kind: 'weekdays', time: '08:00'},
        enabled: false,
      },
    ],
  });

  now.t = NINE + 24 * 60 * 60_000;
  bots.tick();
  assert.equal(sent.length, 0, 'busy: waits');
  busy = false;
  now.t += 5 * 60_000;
  bots.tick();
  assert.equal(sent.length, 1, 'runs once free, and only the one switched on');
  assert.equal(bots.view().bots[0]!.routines[1]!.nextRunAt, null);
  assert.equal(bot.routines[1]!.enabled, false);
});

test('with Bots switched off, due routines wait and nothing new can be made', () => {
  const now = {t: NINE};
  const flag = {on: true};
  const {bots, sent} = makeBots(now, flag);
  const bot = bots.save(null, input);

  flag.on = false;
  now.t = NINE + 24 * 60 * 60_000;
  bots.tick();
  assert.equal(sent.length, 0, 'off: the routine waits');
  assert.throws(() => bots.save(null, input), /Bots is off/);
  assert.throws(
    () => bots.runRoutine(bot.id, bot.routines[0]!.id),
    /Bots is off/,
  );

  flag.on = true;
  bots.tick();
  assert.equal(sent.length, 1, 'back on: it runs');
});

const automation = {
  id: 'a1',
  name: 'Nightly triage',
  prompt: 'Triage new Sentry issues.',
  projectId: 'p-api',
  modelId: null,
  policy: 'auto',
  mcpServers: null,
  schedule: {kind: 'daily', time: '02:00'},
  enabled: true,
  notify: true,
  attachments: [
    {id: 'f1.md', name: 'how.md', mediaType: 'text/markdown', size: 3},
  ],
  createdAt: 0,
  updatedAt: 0,
  nextRunAt: null,
  lastRunAt: null,
} as const satisfies Automation;

test('an automation becomes a bot with its routine, folders, apps and freedom; then it is gone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'move-'));
  const file = join(dir, 'automations.json');
  writeFileSync(file, '{"automations":[]}');
  mkdirSync(join(dir, 'a1'));
  writeFileSync(join(dir, 'a1', 'f1.md'), 'hi!');
  const deleted: string[] = [];
  const saved: BotInput[] = [];
  const earlier: BotEarlierRun[][] = [];
  const run = (
    id: string,
    automationId: string,
    startedAt: number,
    threadId: string | null,
  ) =>
    ({
      id,
      automationId,
      threadId,
      startedAt,
      finishedAt: startedAt + 1,
      outcome: 'done',
      summary: `run ${id}`,
      error: null,
      manual: false,
      caughtUp: false,
    }) as const;

  const made = moveAutomationsToBots(
    {
      automations: [automation, {...automation, id: 'a2', name: 'Other'}],
      runs: [
        run('r1', 'a1', 1, 't1'),
        run('r2', 'a1', 2, 't2'),
        run('r3', 'a1', 3, null),
        run('r4', 'a2', 4, 't4'),
      ],
      projectOf: () => ({name: 'api', folders: ['/code/api']}),
      enabledApps: ['sentry', 'linear'],
      filesDir: id => join(dir, id),
      botFolder: id => join(dir, 'bots', id),
      automationsFile: file,
      saveBot: (input, runs) => {
        saved.push(input);
        earlier.push(runs);

        return {
          ...input,
          id: 'b1',
          projectId: 'p',
          threadId: 't',
          createdAt: 0,
          updatedAt: 0,
        } as unknown as Bot;
      },
      deleteAutomation: id => deleted.push(id),
      now: () => 42,
    },
    ['a1'],
  );

  assert.equal(made.length, 1);
  assert.deepEqual(deleted, ['a1'], 'only the one picked');
  const bot = saved[0]!;
  assert.equal(bot.name, 'Nightly triage');
  assert.deepEqual(bot.folders, ['/code/api']);
  assert.deepEqual(bot.mcpServers, ['sentry', 'linear'], 'all apps, as it had');
  assert.deepEqual(
    bot.access,
    {sentry: 'auto', linear: 'auto'},
    'unwatched: acts without asking',
  );
  assert.deepEqual(bot.routines, [
    {
      prompt:
        'Triage new Sentry issues.\n\nFiles for this, in your folder: files/how.md',
      schedule: {kind: 'daily', time: '02:00'},
      enabled: true,
    },
  ]);

  assert.equal(
    readFileSync(join(dir, 'bots', 'b1', 'files', 'how.md'), 'utf8'),
    'hi!',
  );
  assert.ok(
    existsSync(join(dir, 'automations.moved-42.json')),
    'the old list is kept',
  );
  assert.deepEqual(
    earlier[0]!.map(r => r.threadId),
    ['t2', 't1'],
    'its own runs that had a thread go with it, newest first',
  );
});

test('a bot keeps the runs it took over through later edits', () => {
  const {bots} = makeBots({t: NINE});
  const runs = [
    {threadId: 't1', startedAt: 1, outcome: 'done', summary: 'ok'},
  ] as const;
  const bot = bots.save(null, input, [...runs]);
  assert.deepEqual(bot.earlierRuns, runs);
  assert.deepEqual(
    bots.save(bot.id, {...input, name: 'Renamed'}).earlierRuns,
    runs,
  );
  assert.equal(
    bots.save(null, input).earlierRuns,
    undefined,
    'a new bot has none',
  );
});

test('a read-only automation becomes a bot that only reads its apps', () => {
  const bot = botFromAutomation(
    {
      ...automation,
      policy: 'read-only',
      mcpServers: ['sentry'],
      attachments: [],
    },
    undefined,
    [],
  );

  assert.deepEqual(bot.access, {sentry: 'read'});
  assert.equal(bot.folders, undefined);
  assert.equal(bot.routines[0]!.prompt, 'Triage new Sentry issues.');
});

test('standing answers from its cards go to the bot, newest first, without duplicates', () => {
  const {bots} = makeBots({t: NINE});
  const bot = bots.save(null, input);
  const send = {kind: 'mcp', server: 'gmail', tool: 'send'} as const;
  const draft = {kind: 'mcp', server: 'gmail', tool: 'draft'} as const;

  bots.remember(bot.id, [{decision: 'allow', match: send}]);
  bots.remember(bot.id, [{decision: 'allow', match: draft}]);
  bots.remember(bot.id, [{decision: 'deny', match: send}]);

  assert.deepEqual(bots.ofProject('p1')?.rules, [
    {decision: 'deny', match: send},
    {decision: 'allow', match: draft},
  ]);
});

const noModel = {
  settings: {smallModel: undefined, modelFor: () => null},
  catalog: {},
} as unknown as Parameters<typeof botGate>[0];

const call = {
  sessionId: 's',
  callId: 'c',
  toolName: 'call_tool',
  input: {},
  signal: new AbortController().signal,
};

function gateFor(access: StoredBot['access']) {
  const bot = {name: 'Mira', access} as StoredBot;

  return botGate(noModel, () => bot).gate!;
}

const mcp = (decision: 'allow' | 'ask', readOnly: boolean) => ({
  decision,
  readOnly,
  action: {kind: 'mcp' as const, server: 'gmail', tool: 'send', input: {}},
});

test('an app it may only read refuses changes but lets reads through', async () => {
  const gate = gateFor({gmail: 'read'});
  const change = await gate(call, mcp('allow', false));
  assert.equal(change?.decision, 'deny');
  assert.match(change?.refusal ?? '', /only read from gmail/);
  assert.equal((await gate(call, mcp('allow', true)))?.decision, 'allow');
});

test('"asks first" asks about changes even under a loose policy; "does it all" skips the question', async () => {
  assert.equal(
    (await gateFor({gmail: 'ask'})(call, mcp('allow', false)))?.decision,
    'ask',
  );

  assert.equal(
    (await gateFor(undefined)(call, mcp('allow', false)))?.decision,
    'ask',
    'an app without a setting asks',
  );

  assert.equal(
    (await gateFor({gmail: 'auto'})(call, mcp('ask', false)))?.decision,
    'allow',
  );
});

test("a bot's activity lists what it did with the app behind catalog calls, and what it asked", () => {
  const base = {sessionId: 's'};
  let seq = 0;
  const e = (x: object) => ({...base, seq: seq++, ...x}) as CoreEvent;
  const events = [
    e({
      type: 'turn.started',
      at: NINE,
      text: 'Brief me',
      intent: {kind: 'routine', routineId: 'r'},
    }),
    e({type: 'tool.started', callId: 'a', tool: 'find_tools', input: {}}),
    e({type: 'tool.finished', callId: 'a', ok: true, summary: 'Found 3 tools'}),
    e({
      type: 'tool.started',
      callId: 'b',
      tool: 'call_tool',
      input: {namespace: 'gmail', tool: 'send', arguments: {}},
    }),
    e({
      type: 'approval.request',
      requestId: 'q',
      callId: 'b',
      action: {kind: 'mcp', server: 'gmail', tool: 'send', input: {}},
    }),
    e({type: 'approval.resolved', requestId: 'q', approved: true}),
    e({type: 'tool.finished', callId: 'b', ok: true, summary: 'Sent'}),
  ];

  assert.deepEqual(botActivity(events), [
    {
      callId: 'b',
      app: 'gmail',
      tool: 'send',
      summary: 'Sent',
      ok: true,
      asked: 'approved',
      at: NINE,
      by: 'routine',
    },
  ]);
});
