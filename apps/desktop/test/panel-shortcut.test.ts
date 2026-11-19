import assert from 'node:assert/strict';
import {test} from 'node:test';

import {panelShortcut} from '../src/renderer/src/app/panel-shortcut.ts';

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

const inTerminal = {closest: (s: string) => (s === '.xterm' ? {} : null)};

test('the right panel takes its shortcuts on macOS', () => {
  assert.equal(panelShortcut(key('l', {metaKey: true}), true), 'toggle');
  assert.equal(
    panelShortcut(key('E', {metaKey: true, shiftKey: true}), true),
    'files',
  );

  assert.equal(
    panelShortcut(key('F', {metaKey: true, shiftKey: true}), true),
    'search',
  );

  assert.equal(
    panelShortcut(key('G', {ctrlKey: true, shiftKey: true}), true),
    'changes',
  );

  assert.equal(
    panelShortcut(key('I', {metaKey: true, shiftKey: true}), true),
    'ports',
  );
});

test('the right panel leaves find, dev tools and the shell their keys', () => {
  // Cmd+Shift+G is find's previous match.
  assert.equal(
    panelShortcut(key('G', {metaKey: true, shiftKey: true}), true),
    null,
  );

  // Off macOS, Ctrl+Shift+G is find's and Ctrl+Shift+I opens dev tools.
  assert.equal(
    panelShortcut(key('G', {ctrlKey: true, shiftKey: true}), false),
    null,
  );

  assert.equal(
    panelShortcut(key('I', {ctrlKey: true, shiftKey: true}), false),
    null,
  );

  // Ctrl+L clears a terminal.
  assert.equal(
    panelShortcut(key('l', {ctrlKey: true}, inTerminal), false),
    null,
  );

  assert.equal(panelShortcut(key('l', {ctrlKey: true}), false), 'toggle');
  assert.equal(
    panelShortcut(key('l', {metaKey: true, altKey: true}), true),
    null,
  );

  assert.equal(panelShortcut(key('l', {ctrlKey: true}), true), null);
});
