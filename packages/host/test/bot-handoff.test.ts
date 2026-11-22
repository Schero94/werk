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
} from '../src/bots/bot-handoff.ts';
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

test('a bot alone, or a thread that is no bot, gets no handoff tool', () => {
  const {deps} = world({bots: [MIRA]});
  assert.deepEqual(botHandoffTools(deps).tools, {});
  assert.deepEqual(botHandoffTools({...deps, self: () => undefined}).tools, {});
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
