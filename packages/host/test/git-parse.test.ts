import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  lineCount,
  lineCounts,
  parseLog,
  parseNumstat,
  porcelainCounts,
} from '../src/git/parse.ts';

test('parseLog reads the records LOG_FORMAT writes', () => {
  const out =
    'aaa\x1ffix: thing\x1fAda\x1f1700000000\x1e\nbbb\x1fsubject\x1ftab\there\x1fx\x1e\n';

  assert.deepEqual(parseLog(out), [
    {hash: 'aaa', subject: 'fix: thing', author: 'Ada', time: 1700000000},
    {hash: 'bbb', subject: 'subject', author: 'tab\there', time: 0},
  ]);

  assert.deepEqual(parseLog(''), []);
});

test('parseNumstat reads -z output, binary files as 0', () => {
  const out = '3\t1\tsrc/a.ts\0-\t-\timg.png\0';

  assert.deepEqual(
    [...parseNumstat(out)],
    [
      ['src/a.ts', {additions: 3, deletions: 1}],
      ['img.png', {additions: 0, deletions: 0}],
    ],
  );

  assert.equal(parseNumstat('').size, 0);
});

test('lineCount ignores a final newline', () => {
  assert.equal(lineCount(''), 0);
  assert.equal(lineCount('a'), 1);
  assert.equal(lineCount('a\n'), 1);
  assert.equal(lineCount('a\nb'), 2);
});

test('lineCounts: new files are all additions, deleted ones all deletions', () => {
  assert.deepEqual(lineCounts('', 'a\nb\n', undefined), {
    additions: 2,
    deletions: 0,
  });

  assert.deepEqual(lineCounts('a\n', '', undefined), {
    additions: 0,
    deletions: 1,
  });

  assert.deepEqual(lineCounts('a', 'b', {additions: 1, deletions: 1}), {
    additions: 1,
    deletions: 1,
  });

  assert.deepEqual(lineCounts('a', 'a', undefined), {
    additions: 0,
    deletions: 0,
  });
});

test('porcelainCounts counts every listed file, and the conflicted ones among them', () => {
  // A leading space is part of the code, renames are one line, and a quoted path stays on its line.
  const out = [
    ' M src/a.ts',
    'M  staged.ts',
    'R  old.ts -> new.ts',
    '?? "with\\nnewline.txt"',
    'UU both.ts',
    'AA added.ts',
    'DU deleted-by-us.ts',
    'UD deleted-by-them.ts',
    'DD gone.ts',
    'AU au.ts',
    'UA ua.ts',
    'D  removed.ts',
    '',
  ].join('\n');

  assert.deepEqual(porcelainCounts(out), {changed: 12, unmerged: 7});
  assert.deepEqual(porcelainCounts(''), {changed: 0, unmerged: 0});
});
