import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ripgrepArgs, splitGlobs} from '../src/search-args.ts';

const off = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  include: '',
  exclude: '',
};

test('no options: plain text, smart-case', () => {
  const args = ripgrepArgs('foo');
  assert.ok(args.includes('--fixed-strings') && args.includes('--smart-case'));
  assert.deepEqual(args.slice(-3), ['-e', 'foo', '.']);
});

test('case, word and regex map to flags', () => {
  const plain = ripgrepArgs('x', off);
  assert.ok(plain.includes('-i') && plain.includes('-F'));
  assert.ok(!plain.includes('-s') && !plain.includes('-w'));

  const all = ripgrepArgs('x', {
    ...off,
    caseSensitive: true,
    wholeWord: true,
    regex: true,
  });

  assert.ok(all.includes('-s') && all.includes('-w'));
  assert.ok(!all.includes('-i') && !all.includes('-F'));
});

test('a query that looks like a flag stays a query', () => {
  assert.deepEqual(ripgrepArgs('--files', off).slice(-3), [
    '-e',
    '--files',
    '.',
  ]);
});

test('include and exclude become globs, and .git stays out', () => {
  const args = ripgrepArgs('x', {
    ...off,
    include: '*.ts, src/**',
    exclude: 'dist/**',
  });

  assert.deepEqual(
    args.filter(a => a.startsWith('--glob')),
    ['--glob=*.ts', '--glob=src/**', '--glob=!dist/**', '--glob=!.git'],
  );
});

test('splitGlobs keeps commas inside braces and escaped commas', () => {
  assert.deepEqual(splitGlobs('*.{ts,tsx}, a\\,b ,, '), [
    '*.{ts,tsx}',
    'a\\,b',
  ]);
});
