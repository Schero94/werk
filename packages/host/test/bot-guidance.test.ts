import assert from 'node:assert/strict';
import {test} from 'node:test';

import {BOT_TURN_BUDGET_MS, botGuidance} from '../src/bots/bot-guidance.ts';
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

test('threads that are not a bot conversation are never hurried', async () => {
  const t = timeNote(() => undefined);
  await t.check('turn');
  t.advance(BOT_TURN_BUDGET_MS * 10);
  assert.equal(await t.check('step'), undefined);
});
