import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
import {MESSAGE_BOT} from '@n8n-loop/protocol/host-api/bots';

import {
  MAX_PER_TURN,
  MAX_ROUNDS,
  botHandoffTools,
  handoffReply,
  type HandoffDeps,
  botRequests,
  currentRequests,
  ENDED_FOR_MS,
  isOpenRequest,
  openRequestsNote,
  refusalsNote,
  refusedForAnswer,
  taskReply,
  withoutAddress,
} from '../src/bots/bot-handoff.ts';
import {botSettingsTools} from '../src/bots/bot-settings-tool.ts';
import type {StoredBot} from '../src/bots/bots.ts';
import type {OutgoingMessage} from '../src/threads/message-queue.ts';

function bot(id: string, name: string): StoredBot {
  return {
    id,
    name,
    job: `${name}'s job.`,
    mcpServers: [],
    access: {},
    rules: [],
    policy: 'ask',
    routines: [],
    projectId: `p-${id}`,
    threadId: `t-${id}`,
    createdAt: 0,
    updatedAt: 0,
  } as unknown as StoredBot;
}

/** The requests `me` handed that are still open, by bot and what they wait on. */
function openRequests(
  me: StoredBot,
  bots: StoredBot[],
  events: (threadId: string) => readonly CoreEvent[],
) {
  return botRequests(me, bots, {events})
    .filter(isOpenRequest)
    .map(r => ({
      name: r.toName,
      ...(r.waitingFor && {waitingFor: r.waitingFor}),
    }));
}

const MIRA = bot('a', 'Mira');
const SCOUT = bot('b', 'Scout');
const WATCH = bot('c', 'Watch');

/** A world of bot threads; what the tool sends is recorded, not run. */
function world(opts: {
  self?: StoredBot;
  bots?: StoredBot[];
  start?: CoreEvent;
  extra?: CoreEvent[];
}) {
  const events = new Map<string, CoreEvent[]>();
  const self = opts.self ?? MIRA;
  events.set(self.threadId, [
    opts.start ?? ({type: 'turn.started', at: 1} as unknown as CoreEvent),
    ...(opts.extra ?? []),
    {
      type: 'tool.started',
      callId: 'now',
      tool: MESSAGE_BOT,
    } as unknown as CoreEvent,
  ]);

  const sent: {threadId: string; message: OutgoingMessage}[] = [];
  const deps: HandoffDeps = {
    self: () => self,
    bots: () => opts.bots ?? [MIRA, SCOUT, WATCH],
    events: id => events.get(id) ?? [],
    send(threadId, message) {
      sent.push({threadId, message});
    },
  };

  return {deps, sent};
}

async function call(deps: HandoffDeps, input: {bot: string; message: string}) {
  const tool = botHandoffTools(deps).tools[MESSAGE_BOT];
  assert.ok(tool, 'the tool is offered');

  return tool.run(input, {
    signal: new AbortController().signal,
  } as never) as Promise<{
    ok: boolean;
    output?: string;
    error?: string;
    content?: string;
    summary?: string;
  }>;
}

const finished = (answer: string): CoreEvent[] =>
  [
    {type: 'turn.started', at: 2},
    {type: 'assistant.delta', text: answer},
    {type: 'turn.finished', status: 'completed', at: 3},
  ] as unknown as CoreEvent[];

const text = (r: object) => JSON.stringify(r);

test('every bot gets the handoff tool, even alone, with a description that lists no bots; other threads get none', () => {
  const {deps} = world({bots: [MIRA]});
  const tool = botHandoffTools(deps).tools[MESSAGE_BOT];
  assert.ok(tool);
  assert.doesNotMatch(String(tool.spec.description), /Scout|Watch/);
  assert.deepEqual(botHandoffTools({...deps, self: () => undefined}).tools, {});
});

/** Asks the bots note as it would be between steps. */
function rosterCheck(deps: HandoffDeps) {
  const source = botHandoffTools(deps).notes?.find(n => n.id === 'bot-roster');
  assert.ok(source);

  return async (last?: string) =>
    source.check({moment: 'step', ...(last !== undefined && {last})});
}

test('with no other bots yet, message_bot says so and how to get one', async () => {
  const {deps, sent} = world({bots: [MIRA]});
  const r = await call(deps, {bot: 'Ledger', message: 'Track my spending'});
  assert.equal(r.ok, false);
  assert.equal(sent.length, 0);
  assert.match(text(r), /no other bots yet/);
  assert.match(text(r), /loop_bots/);
  // And the note has nothing to say until there is one.
  assert.equal(await rosterCheck(deps)(), undefined);
});

test('the bots note lists the others, and is told again only when they change', async () => {
  const bots = [MIRA, SCOUT];
  const {deps} = world({bots});
  const check = rosterCheck({...deps, bots: () => bots});

  const first = await check();
  assert.ok(first);
  assert.match(first.text, /Scout \(Scout's job\.\)/);
  assert.doesNotMatch(first.text, /Mira/);
  assert.equal(await check(first.key), undefined);

  bots.push(WATCH);
  const second = await check(first.key);
  assert.ok(second);
  assert.match(second.text, /Scout.*Watch/);

  bots.splice(1);
  assert.match((await check(second.key))?.text ?? '', /no other bots now/);
});

test('a bot makes another bot, then hands it work in the same turn', async () => {
  const me = {...MIRA, canCreateBots: true, policy: 'yolo'} as StoredBot;
  const LEDGER = bot('l', 'Ledger');
  const bots: StoredBot[] = [me];
  const {deps, sent} = world({self: me});
  const handoffDeps: HandoffDeps = {...deps, bots: () => bots};
  const ctx = {signal: new AbortController().signal} as never;

  // Both tools are built once, at the start of the turn, while Mira is alone.
  const handoff = botHandoffTools(handoffDeps);
  const settings = botSettingsTools({
    self: () => me,
    bots: () => bots,
    events: deps.events,
    save(_id, input) {
      const made = {...LEDGER, name: input.name, job: input.job};
      bots.push(made);

      return made;
    },
    apps: () => [],
    knownModel: () => true,
    rebuild() {},
  }).tools.loop_bots!;

  const roster = handoff.notes!.find(n => n.id === 'bot-roster')!;
  assert.equal(await roster.check({moment: 'turn'}), undefined);

  const make = {action: 'create', name: 'Ledger', job: 'Tracks spending.'};
  const a = await settings.policy.approval?.(make, ctx);
  assert.ok(a && a.action.kind === 'app');
  const made = (await settings.run(make, {
    ...(ctx as object),
    approved: {kind: 'app', proposal: a.action.proposal},
  } as never)) as {ok: boolean; output?: string};

  assert.ok(made.ok);
  assert.match(text(made), /message_bot now/);

  // The next step's note names the new bot…
  const note = await roster.check({moment: 'step', step: 1});
  assert.match(note?.text ?? '', /Ledger \(Tracks spending\.\)/);

  // …and the tool built before it existed reaches it.
  const r = (await handoff.tools[MESSAGE_BOT]!.run(
    {bot: 'Ledger', message: 'Track my October spending'},
    ctx,
  )) as {ok: boolean};

  assert.equal(r.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.threadId, LEDGER.threadId);
  assert.match(sent[0]!.message.text, /Track my October spending/);
});

test('names the target by id as well as by name', async () => {
  const {deps, sent} = world({});
  const r = await call(deps, {bot: WATCH.id, message: 'x'});
  assert.equal(r.ok, true);
  assert.equal(sent[0]!.threadId, WATCH.threadId);
});

test("hands the message to the named bot, marked as from the sender, and doesn't wait for it", async () => {
  const {deps, sent} = world({});
  const r = await call(deps, {bot: 'scout', message: 'Find flights to Lisbon'});

  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.threadId, SCOUT.threadId);
  assert.match(sent[0]!.message.text, /Mira/);
  assert.match(sent[0]!.message.text, /Find flights to Lisbon/);
  assert.deepEqual(sent[0]!.message.intent, {
    kind: 'bot',
    fromId: MIRA.id,
    fromName: 'Mira',
    chain: [MIRA.id],
  });

  assert.equal(r.ok, true);
  assert.match(text(r), /arrives as a new message/);
});

test('refuses an unknown bot and names the ones there are', async () => {
  const {deps, sent} = world({});
  const r = await call(deps, {bot: 'Ledger', message: 'x'});
  assert.equal(sent.length, 0);
  assert.match(text(r), /no other bot called Ledger/);
  assert.match(text(r), /Scout, Watch/);
});

test("won't send a request back to a bot already on it", async () => {
  const {deps, sent} = world({
    self: SCOUT,
    start: {
      type: 'turn.started',
      at: 1,
      intent: {
        kind: 'bot',
        fromId: MIRA.id,
        fromName: 'Mira',
        chain: [MIRA.id],
      },
    } as unknown as CoreEvent,
  });

  const r = await call(deps, {bot: 'Mira', message: 'which dates?'});
  assert.equal(sent.length, 0);
  assert.match(text(r), /already working on this request/);
});

test('an answer to what a bot asked in an earlier turn goes back as its answer, not a new request', async () => {
  const asked = {
    type: 'turn.started',
    at: 0,
    intent: {
      kind: 'bot',
      fromId: MIRA.id,
      fromName: 'Mira',
      chain: [MIRA.id],
    },
  } as unknown as CoreEvent;

  // Scout finished Mira's request earlier; now a thread it started reports back.
  const {deps, sent} = world({
    self: SCOUT,
    start: {
      type: 'turn.started',
      at: 5,
      intent: {kind: 'task-reply', threadId: 't1', title: 'Flights'},
    } as unknown as CoreEvent,
  });

  const events = deps.events;
  deps.events = id =>
    id === SCOUT.threadId ? [asked, ...events(id)] : events(id);

  const r = await call(deps, {
    bot: 'Mira',
    message: 'Here are the rest of the flights.',
    answering: true,
  } as never);

  assert.equal(r.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.threadId, MIRA.threadId);
  assert.match(sent[0]!.message.text, /^\[Answer from Scout\] Here are/);
  assert.deepEqual(sent[0]!.message.intent, {
    kind: 'bot-reply',
    fromId: SCOUT.id,
    fromName: 'Scout',
    chain: [],
    round: 1,
  });
});

test('reporting back to a bot that asked, when work came back, is an answer even without saying so', async () => {
  const asked = {
    type: 'turn.started',
    at: 0,
    intent: {kind: 'bot', fromId: MIRA.id, fromName: 'Mira', chain: [MIRA.id]},
  } as unknown as CoreEvent;

  const {deps, sent} = world({
    self: SCOUT,
    start: {
      type: 'turn.started',
      at: 5,
      intent: {kind: 'task-reply', threadId: 't1', title: 'Flights'},
    } as unknown as CoreEvent,
  });

  const events = deps.events;
  deps.events = id =>
    id === SCOUT.threadId ? [asked, ...events(id)] : events(id);

  const r = await call(deps, {
    bot: 'Mira',
    message: 'Here are the rest of the flights.',
  } as never);

  assert.equal(r.ok, true);
  assert.match(sent[0]!.message.text, /^\[Answer from Scout\]/);
  assert.equal(sent[0]!.message.intent?.kind, 'bot-reply');
});

test('answering refuses a bot that never asked, and one asking in this very turn', async () => {
  const never = world({self: SCOUT});
  const r1 = await call(never.deps, {
    bot: 'Mira',
    message: 'x',
    answering: true,
  } as never);

  assert.equal(never.sent.length, 0);
  assert.match(text(r1), /never asked you/);

  const now = world({
    self: SCOUT,
    start: {
      type: 'turn.started',
      at: 1,
      intent: {
        kind: 'bot',
        fromId: MIRA.id,
        fromName: 'Mira',
        chain: [MIRA.id],
      },
    } as unknown as CoreEvent,
  });

  const r2 = await call(now.deps, {
    bot: 'Mira',
    message: 'x',
    answering: true,
  } as never);

  assert.equal(now.sent.length, 0);
  assert.match(text(r2), /goes back to it on its own/);
});

test('stops a request that already passed through the most bots', async () => {
  const fourth = bot('d', 'Ledger');
  const {deps, sent} = world({
    self: WATCH,
    bots: [MIRA, SCOUT, WATCH, fourth],
    start: {
      type: 'turn.started',
      at: 1,
      intent: {
        kind: 'bot',
        fromId: SCOUT.id,
        fromName: 'Scout',
        chain: [MIRA.id, SCOUT.id],
      },
    } as unknown as CoreEvent,
  });

  const r = await call(deps, {bot: 'Ledger', message: 'x'});
  assert.equal(sent.length, 0);
  assert.match(text(r), /went through 3 bots/);
});

test('allows a set number of handoffs per turn, then refuses', async () => {
  const before = Array.from(
    {length: MAX_PER_TURN},
    (_, i) =>
      ({
        type: 'tool.started',
        callId: `c${i}`,
        tool: MESSAGE_BOT,
      }) as unknown as CoreEvent,
  );

  const {deps, sent} = world({extra: before});
  const r = await call(deps, {bot: 'Scout', message: 'x'});
  assert.equal(sent.length, 0);
  assert.match(text(r), new RegExp(`handed off ${MAX_PER_TURN} times`));

  const fine = world({extra: before.slice(1)});
  await call(fine.deps, {bot: 'Scout', message: 'x'});
  assert.equal(fine.sent.length, 1);
});

const handoff = (chain: string[], round?: number): CoreEvent =>
  ({
    type: 'turn.started',
    at: 2,
    intent: {
      kind: 'bot',
      fromId: MIRA.id,
      fromName: 'Mira',
      chain,
      ...(round && {round}),
    },
  }) as unknown as CoreEvent;

test('when the other bot finishes, its answer goes back to the sender as a new message', () => {
  const [, ...rest] = finished('Three flights under €300.');
  const reply = handoffReply(
    SCOUT,
    [handoff([MIRA.id]), ...rest],
    [MIRA, SCOUT],
  );

  assert.ok(reply);
  assert.equal(reply.threadId, MIRA.threadId);
  assert.match(
    reply.message.text,
    /^\[Answer from Scout\] Three flights under €300\./,
  );

  assert.deepEqual(reply.message.intent, {
    kind: 'bot-reply',
    fromId: SCOUT.id,
    fromName: 'Scout',
    chain: [],
    round: 1,
  });
});

test('says so when the other bot failed, and stays quiet when the user stopped it', () => {
  const failed = handoffReply(
    SCOUT,
    [
      handoff([MIRA.id]),
      {
        type: 'turn.finished',
        status: 'failed',
        error: 'no key',
        at: 3,
      } as unknown as CoreEvent,
    ],
    [MIRA, SCOUT],
  );

  assert.match(failed!.message.text, /couldn't finish this: no key/);
  assert.equal(
    failed!.message.intent?.kind === 'bot-reply' &&
      failed!.message.intent.failed,
    true,
  );

  const stopped = handoffReply(
    SCOUT,
    [
      handoff([MIRA.id]),
      {
        type: 'turn.finished',
        status: 'cancelled',
        at: 3,
      } as unknown as CoreEvent,
    ],
    [MIRA, SCOUT],
  );

  assert.equal(stopped, null);
  // A turn the user started gets no reply sent anywhere.
  assert.equal(handoffReply(SCOUT, finished('hi'), [MIRA, SCOUT]), null);
});

test('a request cut off by the app closing still answers the sender once the resumed turn finishes', () => {
  const cut = [
    handoff([MIRA.id]),
    {
      type: 'approval.request',
      requestId: 'r1',
      action: {kind: 'mcp', server: 'browser', tool: 'browser_open'},
    },
    {type: 'turn.finished', status: 'interrupted', at: 3},
  ] as unknown as CoreEvent[];

  // Cut off: nothing goes back yet.
  assert.equal(handoffReply(SCOUT, cut, [MIRA, SCOUT]), null);

  const resumed = [
    ...cut,
    {type: 'turn.started', at: 4, intent: {kind: 'resume'}},
  ] as unknown as CoreEvent[];

  const ev = () => resumed;
  // While the resumed turn runs, the sender still sees the request open.
  assert.deepEqual(openRequests(MIRA, [MIRA, SCOUT], ev), [{name: 'Scout'}]);

  resumed.push(
    {
      type: 'assistant.delta',
      text: 'Two flights on Monday.',
    } as unknown as CoreEvent,
    {type: 'turn.finished', status: 'completed', at: 5} as unknown as CoreEvent,
  );

  const reply = handoffReply(SCOUT, resumed, [MIRA, SCOUT]);
  assert.equal(reply?.threadId, MIRA.threadId);
  assert.match(
    reply!.message.text,
    /^\[Answer from Scout\] Two flights on Monday\./,
  );

  assert.deepEqual(openRequests(MIRA, [MIRA, SCOUT], ev), []);
});

test('with the answer back, the sender can ask again, but only so many rounds', async () => {
  const back = (round: number): CoreEvent =>
    ({
      type: 'turn.started',
      at: 4,
      intent: {
        kind: 'bot-reply',
        fromId: SCOUT.id,
        fromName: 'Scout',
        chain: [],
        round,
      },
    }) as unknown as CoreEvent;

  const again = world({start: back(1)});
  await call(again.deps, {bot: 'Scout', message: 'and in May?'});
  assert.equal(again.sent.length, 1);
  assert.deepEqual(again.sent[0]!.message.intent, {
    kind: 'bot',
    fromId: MIRA.id,
    fromName: 'Mira',
    chain: [MIRA.id],
    round: 1,
  });

  const done = world({start: back(MAX_ROUNDS)});
  const r = await call(done.deps, {bot: 'Scout', message: 'and June?'});
  assert.equal(done.sent.length, 0);
  assert.match(text(r), /back and forth/);
});

const TASK = {id: 'task-1', title: 'Explore sidebar designs'};

const briefed = {
  type: 'turn.started',
  at: 2,
  intent: {kind: 'task', fromId: MIRA.id, fromName: 'Mira'},
} as unknown as CoreEvent;

test("a thread a bot started sends its answer back to the bot, titled, once it's done", () => {
  const [, ...rest] = finished('Three options, in pages/sidebar.');
  const reply = taskReply(TASK, [briefed, ...rest], MIRA);
  assert.ok(reply);
  assert.equal(reply.threadId, MIRA.threadId);
  assert.equal(
    reply.message.text,
    '[Message from Explore sidebar designs] Three options, in pages/sidebar.',
  );

  assert.deepEqual(reply.message.intent, {
    kind: 'task-reply',
    threadId: TASK.id,
    title: TASK.title,
  });
});

test('a resumed task still answers; a later turn the user started there, or a stopped one, does not', () => {
  const resumed = [
    briefed,
    {type: 'turn.finished', status: 'interrupted', at: 3},
    {type: 'turn.started', at: 4, intent: {kind: 'resume'}},
    {type: 'assistant.delta', text: 'Done.'},
    {type: 'turn.finished', status: 'completed', at: 5},
  ] as unknown as CoreEvent[];

  assert.match(taskReply(TASK, resumed, MIRA)!.message.text, /Done\.$/);

  const [, ...rest] = finished('ok');
  assert.equal(
    taskReply(TASK, [briefed, ...rest, ...finished('more')], MIRA),
    null,
  );

  const stopped = [
    briefed,
    {type: 'turn.finished', status: 'cancelled', at: 3},
  ] as unknown as CoreEvent[];

  assert.equal(taskReply(TASK, stopped, MIRA), null);
  // Started by another bot than the one whose thread started it: not sent.
  assert.equal(taskReply(TASK, [briefed, ...rest], SCOUT), null);
});

test("a bot learns that a bot it asked is stuck on the user's go-ahead, and on what, until it answers", () => {
  const asked = {
    type: 'turn.started',
    at: 5,
    text: '[From Mira] Find flights',
    intent: {kind: 'bot', fromId: MIRA.id, fromName: 'Mira', chain: [MIRA.id]},
  };

  const card = {
    type: 'approval.request',
    requestId: 'r1',
    action: {
      kind: 'mcp',
      server: 'browser',
      tool: 'browser_open',
      summary: 'open Google Flights for Berlin to Chennai',
    },
  };

  const scout: CoreEvent[] = [asked, card] as unknown as CoreEvent[];
  const watch: CoreEvent[] = [{...asked, at: 6}] as unknown as CoreEvent[];
  const threads = new Map([
    [SCOUT.threadId, scout],
    [WATCH.threadId, watch],
  ]);

  const ev = (id: string) => threads.get(id) ?? [];

  const open = openRequests(MIRA, [MIRA, SCOUT, WATCH], ev);
  assert.deepEqual(open, [
    {
      name: 'Scout',
      waitingFor: 'open Google Flights for Berlin to Chennai',
    },
    {name: 'Watch'},
  ]);

  const note = openRequestsNote(
    botRequests(MIRA, [MIRA, SCOUT, WATCH], {events: ev}),
  )!;

  assert.match(
    note,
    /Scout \("Find flights"\) is waiting on the user's go-ahead.*Google Flights/,
  );

  assert.match(note, /Watch \("Find flights"\) is still working on it/);

  // Approved: working again. Answered: no longer open. Another bot's request: not this one's.
  scout.push({
    type: 'approval.resolved',
    requestId: 'r1',
    approved: true,
  } as unknown as CoreEvent);

  assert.deepEqual(openRequests(MIRA, [MIRA, SCOUT], ev), [{name: 'Scout'}]);
  scout.push({
    type: 'turn.finished',
    status: 'completed',
  } as unknown as CoreEvent);

  assert.deepEqual(openRequests(MIRA, [MIRA, SCOUT], ev), []);
  assert.deepEqual(openRequests(SCOUT, [SCOUT, WATCH], ev), []);
  assert.equal(openRequestsNote([]), undefined);
});

test('a bot reading an answer is told what the user refused there, as fact', () => {
  const asked = {
    type: 'turn.started',
    at: 5,
    intent: {kind: 'bot', fromId: MIRA.id, fromName: 'Mira', chain: [MIRA.id]},
  };

  const card = (requestId: string, path: string) => ({
    type: 'approval.request',
    requestId,
    action: {kind: 'write', path, preview: ''},
  });

  const scout = [
    // An earlier request's refusal isn't this answer's.
    {...asked, at: 1},
    card('old', 'old.js'),
    {type: 'approval.resolved', requestId: 'old', approved: false},
    {type: 'turn.finished', status: 'completed'},
    asked,
    card('r1', 'cart.js'),
    {type: 'approval.resolved', requestId: 'r1', approved: false},
    card('r2', 'cart.js'),
    {type: 'approval.resolved', requestId: 'r2', approved: false},
    card('r3', 'notes.md'),
    {type: 'approval.resolved', requestId: 'r3', approved: true},
    {type: 'turn.finished', status: 'completed'},
  ] as unknown as CoreEvent[];

  const answer = {
    type: 'turn.started',
    at: 9,
    intent: {kind: 'bot-reply', fromId: SCOUT.id, fromName: 'Scout', chain: []},
  };

  const mira: CoreEvent[] = [] as CoreEvent[];
  const threads = new Map([
    [SCOUT.threadId, scout],
    [MIRA.threadId, mira],
  ]);

  const ev = (id: string) => threads.get(id) ?? [];

  // A turn the user started reads no answer.
  assert.equal(refusedForAnswer(MIRA, [MIRA, SCOUT], ev), undefined);

  mira.push(answer as unknown as CoreEvent);
  const refused = refusedForAnswer(MIRA, [MIRA, SCOUT], ev);
  assert.deepEqual(refused, {name: 'Scout', asks: ['write cart.js']});
  assert.match(
    refusalsNote(refused!),
    /the user said no to its asking to write cart\.js/,
  );

  assert.match(refusalsNote(refused!), /at the foot of yours/);
});

test("an answer loses the asker's name it opens with, and nothing else", () => {
  assert.equal(
    withoutAddress("Mira, I haven't made it.", 'Mira'),
    "I haven't made it.",
  );

  assert.equal(withoutAddress('mira: done', 'Mira'), 'Done');
  assert.equal(
    withoutAddress('Mirage is a band.', 'Mira'),
    'Mirage is a band.',
  );

  assert.equal(
    withoutAddress('I asked Mira, then left.', 'Mira'),
    'I asked Mira, then left.',
  );
});

test('every request a bot handed out has a state read from the other conversation: stopped, failed, done, queued', () => {
  const ask = (seq: number, text: string, at: number) =>
    ({
      type: 'turn.started',
      seq,
      at,
      text: `[From Mira] ${text}`,
      intent: {
        kind: 'bot',
        fromId: MIRA.id,
        fromName: 'Mira',
        chain: [MIRA.id],
      },
    }) as unknown as CoreEvent;

  const end = (status: string) =>
    ({type: 'turn.finished', status}) as unknown as CoreEvent;

  const scout = [
    ask(1, 'Fix the totals', 100),
    end('completed'),
    ask(3, 'Add MAX_QTY', 200),
    end('cancelled'),
    ask(5, 'Run the tests', 300),
    end('failed'),
    // The user's own message: not a request.
    {type: 'turn.started', seq: 7, at: 400, text: 'hi'} as unknown as CoreEvent,
  ];

  const queued: OutgoingMessage[] = [
    {
      text: '[From Mira] Check VAT',
      attachments: [],
      intent: {
        kind: 'bot',
        fromId: MIRA.id,
        fromName: 'Mira',
        chain: [MIRA.id],
      },
    },
    {text: 'From the user', attachments: []},
  ];

  const all = botRequests(MIRA, [MIRA, SCOUT], {
    events: id => (id === SCOUT.threadId ? scout : []),
    queued: id => (id === SCOUT.threadId ? queued : []),
  });

  assert.deepEqual(
    all.map(r => [r.text, r.state]),
    [
      ['Fix the totals', 'done'],
      ['Add MAX_QTY', 'stopped'],
      ['Run the tests', 'failed'],
      ['Check VAT', 'queued'],
    ],
  );

  // Answered ones drop out; ended ones stay a day.
  assert.deepEqual(
    currentRequests(all, 1000).map(r => r.state),
    ['stopped', 'failed', 'queued'],
  );

  assert.deepEqual(
    currentRequests(all, 300 + ENDED_FOR_MS).map(r => r.state),
    ['queued'],
  );

  // The asking bot learns the stopped one won't answer, and the queued one hasn't started.
  const note = openRequestsNote(currentRequests(all, 1000))!;
  assert.match(note, /Scout \("Check VAT"\) hasn't started it yet/);
  assert.match(
    note,
    /stopped before they were answered[^]*Scout \("Add MAX_QTY"\)/,
  );

  assert.doesNotMatch(note, /Run the tests/);
});

test('a request cut off and never picked up counts as stopped once other work starts there', () => {
  const scout = [
    {
      type: 'turn.started',
      seq: 1,
      at: 1,
      text: '[From Mira] Fix it',
      intent: {
        kind: 'bot',
        fromId: MIRA.id,
        fromName: 'Mira',
        chain: [MIRA.id],
      },
    },
    {type: 'turn.started', seq: 2, at: 2, text: 'something else'},
  ] as unknown as CoreEvent[];

  assert.deepEqual(
    botRequests(MIRA, [MIRA, SCOUT], {events: () => scout}).map(r => r.state),
    ['stopped'],
  );
});

test("a working request carries the other bot's status line", () => {
  const scout = [
    {
      type: 'turn.started',
      seq: 1,
      at: 1,
      text: '[From Mira] Fix it',
      intent: {
        kind: 'bot',
        fromId: MIRA.id,
        fromName: 'Mira',
        chain: [MIRA.id],
      },
    },
  ] as unknown as CoreEvent[];

  const [r] = botRequests(MIRA, [MIRA, SCOUT], {
    events: id => (id === SCOUT.threadId ? scout : []),
    status: id => (id === SCOUT.id ? 'Reading cart.js' : undefined),
  });

  assert.equal(r?.state, 'working');
  assert.equal(r?.status, 'Reading cart.js');
  assert.equal(r?.id, `${SCOUT.id}:1`);
});
