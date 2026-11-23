import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  BOT_TURN_BUDGET_MS,
  botContext,
  botGuidance,
} from '../src/bots/bot-guidance.ts';
import type {StoredBot} from '../src/bots/bots.ts';

const bot = {name: 'Ledger', job: '', routines: []} as unknown as StoredBot;

function timeNote(botOf: () => StoredBot | undefined) {
  let clock = 0;
  const source = botGuidance(botOf, () => clock).notes![0]!;

  return {
    advance: (ms: number) => (clock += ms),
    check: (moment: 'turn' | 'step', last?: string) =>
      source.check({moment, ...(last ? {last} : {})}),
  };
}

test("a bot's turn past a minute is told once to answer with what it has", async () => {
  const t = timeNote(() => bot);
  await t.check('turn');
  t.advance(BOT_TURN_BUDGET_MS - 1);
  assert.equal(await t.check('step'), undefined);

  t.advance(1);
  const note = await t.check('step');
  assert.match(note?.text ?? '', /over a minute/);
  // Told once per turn.
  assert.equal(await t.check('step', note!.key), undefined);

  // A new turn starts the clock again.
  await t.check('turn');
  assert.equal(await t.check('step', note!.key), undefined);
  t.advance(BOT_TURN_BUDGET_MS);
  assert.ok(await t.check('step', note!.key));
});

test("a bot's context says what it can't do, so it doesn't promise it", () => {
  const text = botContext(bot);
  const at = text.indexOf("What it can't do:");
  assert.ok(at > 0);
  const limits = text.slice(at);

  // Routines need the app open, and missed runs fire once.
  assert.match(limits, /only while n8n Loop is open/);
  assert.match(limits, /runs once when it next opens/);
  // No channel to the user outside the app, short of a connected app's tools.
  assert.match(limits, /Slack, phone or email/);
  assert.match(limits, /connected app/);
  // Schedules only, every kind listed, and polling as the way to watch.
  for (const kind of ['daily', 'weekdays', 'weekly', 'hourly'])
    assert.match(limits, new RegExp(kind));
  assert.match(limits, /no event or webhook triggers/);
  assert.match(limits, /check on a routine/);
  // Told to say so and offer the closest thing.
  assert.match(limits, /say so plainly/);
  assert.match(limits, /closest thing/);

  assert.equal(botContext(undefined), '');
});

test('threads that are not a bot conversation are never hurried', async () => {
  const t = timeNote(() => undefined);
  await t.check('turn');
  t.advance(BOT_TURN_BUDGET_MS * 10);
  assert.equal(await t.check('step'), undefined);
});
