import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {priceCall} from '@n8n-loop/core';
import type {UsageRecord} from '@n8n-loop/protocol';

import {botOwner} from '../src/composition/usage.ts';
import {importedRecord, UsageLedger} from '../src/usage-ledger.ts';

const dataDir = () => mkdtempSync(path.join(tmpdir(), 'rokura-ledger-'));
const at = new Date(2026, 10, 21, 10).getTime();

const call = (more: Partial<UsageRecord> = {}): UsageRecord => {
  const usage = {
    input: 1_000_000,
    noCache: 1_000_000,
    cacheRead: 0,
    cacheWrite: 0,
    output: 100_000,
  };

  const price = {input: 3, output: 15};

  return {
    v: 1,
    at,
    feature: 'agent',
    threadId: 't1',
    projectId: 'p1',
    modelId: 'anthropic/sonnet',
    modelName: 'Sonnet',
    providerId: 'anthropic',
    apiModel: 'claude-sonnet',
    status: 'ok',
    usage,
    price,
    cost: priceCall(usage, price),
    ...more,
  };
};

test('a thread keeps what each call cost when it ran, whatever its model is now', () => {
  const ledger = new UsageLedger(dataDir());
  ledger.record(call());
  // Switched to a pricier model: only calls from then on are priced at its rates.
  ledger.record(
    call({
      modelId: 'anthropic/opus',
      modelName: 'Opus',
      price: {input: 15, output: 75},
      cost: priceCall(
        {
          input: 1_000_000,
          noCache: 1_000_000,
          cacheRead: 0,
          cacheWrite: 0,
          output: 0,
        },
        {input: 15, output: 75},
      ),
    }),
  );

  const spend = ledger.spend('t1')!;
  assert.equal(spend.calls, 2);
  assert.equal(spend.cost, 3 + 1.5 + 15);
  assert.deepEqual(
    ledger
      .report()
      .map(e => [e.modelId, e.calls, e.cost?.total])
      .sort(),
    [
      ['anthropic/opus', 1, 15],
      ['anthropic/sonnet', 1, 4.5],
    ],
  );
});

test("the ledger survives a relaunch, and a deleted thread's spend stays in it", () => {
  const dir = dataDir();
  const first = new UsageLedger(dir);
  first.record(call());
  first.record(call({feature: 'memory.observer'}));
  first.record(call({threadId: 't2'}));

  const relaunched = new UsageLedger(dir);
  assert.equal(relaunched.spend('t1')!.calls, 2);
  assert.equal(relaunched.spend('t2')!.calls, 1);
  assert.equal(
    relaunched.report().reduce((s, e) => s + e.calls, 0),
    3,
  );

  assert.deepEqual(readdirSync(path.join(dir, 'usage')).sort(), [
    '2026-11.jsonl',
    'imported.json',
  ]);
});

test('stopped calls and models without prices are counted apart, not as free', () => {
  const ledger = new UsageLedger(dataDir());
  ledger.record(call({status: 'aborted', usage: null, cost: null}));
  ledger.record(call({price: null, cost: null}));

  const spend = ledger.spend('t1')!;
  assert.equal(spend.calls, 2);
  assert.equal(spend.unpriced, 1);
  assert.equal(spend.cost, 0);

  const entries = ledger.report();
  assert.equal(
    entries.reduce((s, e) => s + e.unreported, 0),
    1,
  );

  assert.ok(entries.every(e => e.cost === null));
});

test("work no thread owns is no project's either", () => {
  const ledger = new UsageLedger(dataDir());
  ledger.record(call({feature: 'memory.dream', threadId: undefined}));

  const [e] = ledger.report();
  assert.equal(e!.feature, 'memory.dream');
  assert.equal(e!.projectId, undefined);
});

test("spend is pushed when a thread's call is recorded", () => {
  const ledger = new UsageLedger(dataDir());
  const pushed: number[] = [];
  ledger.onSpend(s => pushed.push(s.calls));
  ledger.record(call());
  ledger.record(call());

  assert.deepEqual(pushed, [1, 2]);
});

test("calls from before the ledger are imported once, priced at their thread's model now and marked approximate", () => {
  const dir = dataDir();
  let imports = 0;

  const legacy = () => {
    imports++;

    return [
      importedRecord(
        {at, feature: 'agent', threadId: 'old', projectId: 'p1'},
        {
          modelId: 'anthropic/sonnet',
          modelName: 'Sonnet',
          providerId: 'anthropic',
          apiModel: 'claude-sonnet',
          price: {
            input: 3,
            output: 15,
            tiers: [{above: 200_000, input: 6, output: 22.5}],
          },
        },
        {
          inputTokens: 2_000_000,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        4,
        priceCall,
      ),
    ];
  };

  const ledger = new UsageLedger(dir, legacy);
  // A call recorded first can't be counted twice by the import.
  ledger.record(call({threadId: 'new'}));

  const spend = ledger.spend('old')!;
  assert.equal(spend.calls, 4);
  // Summed calls are priced at base rates, not as one call over the long-context threshold.
  assert.equal(spend.cost, 6);
  assert.equal(spend.approximate, true);
  assert.equal(ledger.spend('new')!.approximate, false);

  new UsageLedger(dir, legacy).report();
  assert.equal(imports, 1);
});

test("a bot's calls are stamped with it when they're recorded, and keep it after the bot is gone", () => {
  const dir = dataDir();
  let bots = [{id: 'b1', projectId: 'bp', threadId: 'bt'}];
  const privateTo: Record<string, string | undefined> = {own: 'b1'};
  const owner = () => botOwner(bots, id => ({privateTo: privateTo[id]}));

  const ledger = new UsageLedger(dir, undefined, owner);
  ledger.record(call({threadId: 'bt', projectId: 'bp'}));
  // A thread it started for itself, in one of the user's projects.
  ledger.record(call({threadId: 'own', projectId: 'p1'}));
  // Its upkeep, tagged with it by the caller.
  ledger.record(call({feature: 'bot-status', botId: 'b1', threadId: 'bt'}));
  ledger.record(call());

  const botOf = (e: {threadId?: string; feature: string}) =>
    ledger
      .report()
      .find(x => x.threadId === e.threadId && x.feature === e.feature)?.botId;

  assert.equal(botOf({threadId: 'bt', feature: 'agent'}), 'b1');
  assert.equal(botOf({threadId: 'own', feature: 'agent'}), 'b1');
  assert.equal(botOf({threadId: 'bt', feature: 'bot-status'}), 'b1');
  assert.equal(botOf({threadId: 't1', feature: 'agent'}), undefined);

  // Deleted, and its thread taken over by the user: what it spent is still its own.
  bots = [];
  privateTo.own = undefined;
  const relaunched = new UsageLedger(dir, undefined, owner);
  assert.equal(
    relaunched
      .report()
      .filter(e => e.botId === 'b1')
      .reduce((n, e) => n + e.calls, 0),
    3,
  );
});

test("calls written before bots were stamped are matched to a bot by its place when they're read", () => {
  const dir = dataDir();
  new UsageLedger(dir).record(call({threadId: 'bt', projectId: 'bp'}));

  const ledger = new UsageLedger(dir, undefined, () =>
    botOwner([{id: 'b1', projectId: 'bp', threadId: 'bt'}], () => undefined),
  );

  assert.equal(ledger.report()[0]!.botId, 'b1');
});

test('an import over several months keeps every call, each in its own month', () => {
  const dir = dataDir();
  const october = new Date(2026, 9, 3, 10).getTime();
  const records = Array.from({length: 500}, (_, i) =>
    call({at: i % 2 ? at : october, threadId: `t${i}`}),
  );

  const ledger = new UsageLedger(dir, () => records);
  const entries = ledger.report();

  assert.deepEqual(
    readdirSync(path.join(dir, 'usage'))
      .filter(f => f.endsWith('.jsonl'))
      .sort(),
    ['2026-10.jsonl', '2026-11.jsonl'],
  );

  assert.equal(
    entries.reduce((n, e) => n + e.calls, 0),
    500,
  );

  assert.equal(ledger.spend('t1')!.approximate, true);
  // Read back from disk, the same calls are there.
  assert.equal(
    new UsageLedger(dir).report().reduce((n, e) => n + e.calls, 0),
    500,
  );
});
