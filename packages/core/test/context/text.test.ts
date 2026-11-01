import assert from 'node:assert/strict';
import {test} from 'node:test';

import {formatTranscript} from '../../src/intelligence/memory/transcript.ts';
import {safeSlice, wellFormed, wellFormedDeep} from '../../src/shared/text.ts';

const EMOJI = '🔴'; // Two UTF-16 code units.

test('cuts never split a character in two', () => {
  assert.equal(safeSlice(`a${EMOJI}b`, 0, 2), 'a');
  assert.equal(safeSlice(`a${EMOJI}b`, 0, 3), `a${EMOJI}`);
  // A start that would fall mid-character moves back to take all of it.
  assert.equal(safeSlice(`a${EMOJI}`, -1), EMOJI);
  assert.equal(safeSlice(`a${EMOJI}`, -2), EMOJI);
});

test('lone surrogates are replaced, and well-formed values come back as they were', () => {
  assert.equal(wellFormed(EMOJI.slice(0, 1)), '\uFFFD');
  assert.equal(wellFormed(EMOJI.slice(1)), '\uFFFD');
  assert.equal(wellFormed(`ok ${EMOJI}`), `ok ${EMOJI}`);
  const fine = [{role: 'user', content: [{type: 'text', text: EMOJI}]}];
  assert.equal(wellFormedDeep(fine), fine);
  const broken = [
    {role: 'user', content: [{type: 'text', text: `x${EMOJI.slice(0, 1)}`}]},
  ];

  const fixed = wellFormedDeep(broken);
  assert.notEqual(fixed, broken);
  assert.equal(fixed[0]!.content[0]!.text, 'x\uFFFD');
  assert.equal(broken[0]!.content[0]!.text, `x${EMOJI.slice(0, 1)}`);
});

test("the Observer's transcript clips long tool output between characters", () => {
  // The 4,000-character clip falls right after the first half of an emoji.
  const output = `${'y'.repeat(3_999)}${EMOJI}${'z'.repeat(100)}`;
  const transcript = formatTranscript([
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'c1',
          toolName: 'read',
          output: {type: 'text', value: output},
        },
      ],
    },
  ]);

  assert.equal(wellFormed(transcript), transcript);
  assert.doesNotMatch(JSON.stringify(transcript), /\\ud83d/);
});
