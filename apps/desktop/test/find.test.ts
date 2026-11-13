import assert from 'node:assert/strict';
import {test} from 'node:test';

import {invokes} from '@n8n-loop/protocol/host-api/ipc';

import {FIND_VIEW, findBarBounds, findKey} from '../src/main/find-keys.ts';
import {findShortcut} from '../src/renderer/src/features/find/find-shortcut.ts';

const input = (key: string, mods: Partial<Record<string, boolean>> = {}) => ({
  type: 'keyDown',
  key,
  meta: false,
  control: false,
  alt: false,
  shift: false,
  ...mods,
});

test('a browser page passes Cmd+F, Cmd+G, Cmd+Shift+G and Esc to find', () => {
  assert.equal(findKey(input('f', {meta: true}), 'darwin'), 'open');
  assert.equal(findKey(input('g', {meta: true}), 'darwin'), 'next');
  assert.equal(
    findKey(input('G', {meta: true, shift: true}), 'darwin'),
    'previous',
  );

  assert.equal(findKey(input('Escape'), 'darwin'), 'close');
  assert.equal(findKey(input('f', {control: true}), 'linux'), 'open');
});

test('a browser page keeps every other key', () => {
  assert.equal(findKey(input('f'), 'darwin'), null);
  assert.equal(findKey(input('f', {control: true}), 'darwin'), null);
  assert.equal(findKey(input('f', {meta: true, shift: true}), 'darwin'), null);
  assert.equal(findKey(input('f', {meta: true, alt: true}), 'darwin'), null);
  assert.equal(findKey(input('f', {meta: true}), 'win32'), null);
  assert.equal(
    findKey({...input('f', {meta: true}), type: 'keyUp'}, 'darwin'),
    null,
  );
});

test('the bar sits under the window bar at the right, or at the top right of a browser tab', () => {
  assert.deepEqual(findBarBounds({width: 1280, height: 800}, null), {
    x: 1280 - FIND_VIEW.width - 8,
    y: 40,
    width: FIND_VIEW.width,
    height: FIND_VIEW.height,
  });

  const tab = {x: 640, y: 80, width: 600, height: 700};
  assert.deepEqual(findBarBounds({width: 1280, height: 800}, tab), {
    x: 640 + 600 - FIND_VIEW.width - 8,
    y: 80,
    width: FIND_VIEW.width,
    height: FIND_VIEW.height,
  });
});

test('the bar shrinks to a narrow tab and never leaves the window', () => {
  const b = findBarBounds(
    {width: 1280, height: 800},
    {
      x: 0,
      y: 40,
      width: 200,
      height: 500,
    },
  );

  assert.equal(b.width, 200);
  assert.equal(b.x, 0);
});

const key = (
  k: string,
  mods: Partial<KeyboardEvent> = {},
  target: unknown = null,
) =>
  ({
    key: k,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target,
    ...mods,
  }) as KeyboardEvent;

const inside = (selector: string) => ({
  closest: (s: string) => (s.includes(selector) ? {} : null),
});

test('the app window opens find on Cmd+F, except where an editor or terminal has its own', () => {
  assert.equal(findShortcut(key('f', {metaKey: true}), true), 'open');
  assert.equal(findShortcut(key('g', {metaKey: true}), true), 'next');
  assert.equal(
    findShortcut(key('g', {metaKey: true, shiftKey: true}), true),
    'previous',
  );

  assert.equal(findShortcut(key('f', {ctrlKey: true}), false), 'open');
  assert.equal(findShortcut(key('f', {ctrlKey: true}), true), null);
  assert.equal(
    findShortcut(key('f', {metaKey: true}, inside('.monaco-editor')), true),
    null,
  );

  assert.equal(
    findShortcut(key('f', {metaKey: true}, inside('.xterm')), true),
    null,
  );

  assert.equal(findShortcut(key('k', {metaKey: true}), true), null);
});

test('find calls are checked for shape', () => {
  const parse = (name: keyof typeof invokes, ...args: unknown[]) =>
    invokes[name].args.parse(args);

  assert.deepEqual(parse('findOpen', null, 'dash'), [null, 'dash']);
  assert.deepEqual(parse('findOpen', 'browser:abc-1', ''), [
    'browser:abc-1',
    '',
  ]);
  assert.throws(() => parse('findOpen', 'thread-1', ''));
  assert.throws(() => parse('findQuery', 'x'.repeat(1001), false));
  assert.throws(() => parse('findQuery', 'x', 'yes'));
  assert.throws(() => parse('findStep', 1));
});
