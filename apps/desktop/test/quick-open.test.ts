import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  isQuickOpenShortcut,
  splitPath,
} from '../src/renderer/src/features/command-palette/quick-open-logic.ts';

const key = (o: object) => ({
  key: 'p',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...o,
});

test('Cmd+P opens quick open on mac, Ctrl+P elsewhere', () => {
  assert.equal(isQuickOpenShortcut(key({metaKey: true}), true), true);
  assert.equal(isQuickOpenShortcut(key({ctrlKey: true}), false), true);
  assert.equal(isQuickOpenShortcut(key({ctrlKey: true}), true), false);
});

test('rejects alt, shift and other keys', () => {
  assert.equal(
    isQuickOpenShortcut(key({metaKey: true, altKey: true}), true),
    false,
  );
  assert.equal(
    isQuickOpenShortcut(key({metaKey: true, shiftKey: true}), true),
    false,
  );
  assert.equal(
    isQuickOpenShortcut(key({metaKey: true, key: 'k'}), true),
    false,
  );
});

test('splitPath gives name and parent dir', () => {
  assert.deepEqual(splitPath('a/b/c.ts'), {name: 'c.ts', dir: 'a/b'});
  assert.deepEqual(splitPath('c.ts'), {name: 'c.ts', dir: ''});
});

test('rows: recents newest first, search matches deduped', async () => {
  const {quickOpenRows} =
    await import('../src/renderer/src/features/command-palette/quick-open-logic.ts');
  assert.deepEqual(quickOpenRows('', ['a', 'b'], ['x']), [
    {path: 'b', recent: true},
    {path: 'a', recent: true},
  ]);
  assert.deepEqual(quickOpenRows('q', ['a'], ['x', 'x', 'y']), [
    {path: 'x', recent: false},
    {path: 'y', recent: false},
  ]);
  assert.deepEqual(quickOpenRows('', [], []), []);
});
