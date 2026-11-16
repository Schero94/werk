import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {EMPTY_REVIEW} from '@n8n-loop/protocol/host-api/review';

import {compactDiff, readReview, writeReview} from '../src/review.ts';

test('a saved review reads back, and a missing or broken one reads as empty', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'review-'));
  t.after(() => rm(dir, {recursive: true, force: true}));

  assert.deepEqual(await readReview(dir), EMPTY_REVIEW);

  const state = {
    viewed: ['src/a.ts'],
    comments: [
      {
        id: 'c1',
        path: 'src/a.ts',
        side: 'new' as const,
        startLine: 2,
        endLine: 3,
        anchor: 3,
        code: 'x\ny',
        text: 'Rename this',
      },
    ],
    guide: {
      fingerprint: '1-abc',
      steps: [
        {
          id: 's1',
          title: 'Core',
          why: 'Because.',
          supporting: false,
          files: [{path: 'src/a.ts', note: 'The change.'}],
        },
      ],
    },
    asks: [{id: 'q1', question: 'Why?', stepId: 's1', answer: 'So.'}],
  };

  await writeReview(dir, state);
  assert.deepEqual(await readReview(dir), state);

  await writeFile(join(dir, 'review.json'), '{not json');
  assert.deepEqual(await readReview(dir), EMPTY_REVIEW);
});

test('compactDiff keeps the changed lines with a little context', () => {
  const before = ['a', 'b', 'c', 'd', 'e', 'f'].join('\n');
  const after = ['a', 'b', 'c', 'D', 'e', 'f'].join('\n');
  const out = compactDiff(before, after);

  assert.match(out, /^@@ line 4 @@/);
  assert.match(out, /^- d$/m);
  assert.match(out, /^\+ D$/m);
  assert.match(out, /^ {2}c$/m);
  assert.match(out, /^ {2}e$/m);
});
