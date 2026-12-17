import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  windowKeyPush,
  windowMouseNav,
  windowTabKey,
} from '../src/main/window-keys.ts';
import {isSettingsShortcut} from '../src/renderer/src/app/settings-shortcut.ts';
import {tabShortcut} from '../src/renderer/src/app/tab-shortcut.ts';

const input = (key: string, mods: Partial<Record<string, boolean>> = {}) => ({
  type: 'keyDown',
  key,
  meta: false,
  control: false,
  alt: false,
  shift: false,
  ...mods,
});

test('main sends Cmd+W, Cmd+N, Cmd+T and Cmd+, to the page on macOS, Ctrl elsewhere', () => {
  assert.equal(windowKeyPush(input('w', {meta: true}), 'darwin'), 'closeKey');
  assert.equal(windowKeyPush(input('n', {meta: true}), 'darwin'), 'newKey');
  assert.equal(windowKeyPush(input('T', {meta: true}), 'darwin'), 'newTabKey');
  assert.equal(
    windowKeyPush(input(',', {meta: true}), 'darwin'),
    'settingsKey',
  );

  assert.equal(
    windowKeyPush(input(',', {control: true}), 'linux'),
    'settingsKey',
  );

  assert.equal(windowKeyPush(input('w', {control: true}), 'win32'), 'closeKey');
});

test('main leaves other keys, extra modifiers, the wrong modifier and key-ups alone', () => {
  assert.equal(windowKeyPush(input('k', {meta: true}), 'darwin'), null);
  assert.equal(windowKeyPush(input(','), 'darwin'), null);
  assert.equal(windowKeyPush(input(',', {control: true}), 'darwin'), null);
  assert.equal(windowKeyPush(input(',', {meta: true}), 'linux'), null);
  assert.equal(
    windowKeyPush(input(',', {meta: true, control: true}), 'darwin'),
    null,
  );

  assert.equal(
    windowKeyPush(input(',', {meta: true, alt: true}), 'darwin'),
    null,
  );

  assert.equal(
    windowKeyPush(input('<', {meta: true, shift: true}), 'darwin'),
    null,
  );

  assert.equal(
    windowKeyPush({...input(',', {meta: true}), type: 'keyUp'}, 'darwin'),
    null,
  );
});

const key = (o: object) => ({
  key: ',',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...o,
});

test('on the web, Cmd+, opens Settings on macOS, Ctrl+, elsewhere', () => {
  assert.equal(isSettingsShortcut(key({metaKey: true}), true), true);
  assert.equal(isSettingsShortcut(key({ctrlKey: true}), false), true);
  assert.equal(isSettingsShortcut(key({ctrlKey: true}), true), false);
  assert.equal(isSettingsShortcut(key({metaKey: true}), false), false);
});

test('on the web, the typed character counts, not the physical key, and extra modifiers miss', () => {
  // On AZERTY the key that types "," isn't the physical Comma key, and the Comma key types ";".
  assert.equal(isSettingsShortcut(key({metaKey: true, key: ';'}), true), false);
  assert.equal(
    isSettingsShortcut(key({metaKey: true, altKey: true}), true),
    false,
  );

  assert.equal(
    isSettingsShortcut(key({metaKey: true, shiftKey: true}), true),
    false,
  );

  assert.equal(
    isSettingsShortcut(key({metaKey: true, ctrlKey: true}), true),
    false,
  );
});

test('main maps mouse Back and Forward side buttons on press and release, and leaves other mouse events alone', () => {
  assert.equal(windowMouseNav({type: 'mouseDown', button: 'back'}), 'back');
  assert.equal(windowMouseNav({type: 'mouseUp', button: 'back'}), 'back');
  assert.equal(
    windowMouseNav({type: 'mouseDown', button: 'forward'}),
    'forward',
  );

  assert.equal(windowMouseNav({type: 'mouseUp', button: 'forward'}), 'forward');

  assert.equal(windowMouseNav({type: 'mouseUp', button: 'left'}), null);
  assert.equal(windowMouseNav({type: 'mouseUp', button: 'middle'}), null);
  assert.equal(windowMouseNav({type: 'mouseUp', button: 'right'}), null);
  assert.equal(windowMouseNav({type: 'mouseMove', button: 'back'}), null);
  assert.equal(windowMouseNav({type: 'mouseWheel', button: 'back'}), null);
  assert.equal(windowMouseNav({type: 'mouseUp'}), null);
});

test('main maps Slack/Discord workspace (Cmd+1…9) and tab (Ctrl+Tab, Cmd+Shift+[ / ]) shortcuts across platforms', () => {
  assert.deepEqual(windowTabKey(input('Tab', {control: true}), 'darwin'), {
    kind: 'cycle',
    step: 1,
  });

  assert.deepEqual(
    windowTabKey(input('Tab', {control: true, shift: true}), 'darwin'),
    {kind: 'cycle', step: -1},
  );

  assert.deepEqual(
    windowTabKey(
      {...input('{', {meta: true, shift: true}), code: 'BracketLeft'},
      'darwin',
    ),
    {kind: 'cycle', step: -1},
  );

  assert.deepEqual(
    windowTabKey(
      {...input('}', {meta: true, shift: true}), code: 'BracketRight'},
      'darwin',
    ),
    {kind: 'cycle', step: 1},
  );

  assert.deepEqual(
    windowTabKey(
      {...input('[', {control: true, shift: true}), code: 'BracketLeft'},
      'linux',
    ),
    {kind: 'cycle', step: -1},
  );

  assert.deepEqual(
    windowTabKey({...input('1', {meta: true}), code: 'Digit1'}, 'darwin'),
    {kind: 'workspace', index: 1},
  );

  assert.deepEqual(
    windowTabKey({...input('9', {meta: true}), code: 'Digit9'}, 'darwin'),
    {kind: 'workspace', index: 9},
  );

  assert.deepEqual(
    windowTabKey({...input('3', {control: true}), code: 'Digit3'}, 'win32'),
    {kind: 'workspace', index: 3},
  );

  // Unshifted Cmd+[ / ] stays free for Back/Forward; wrong modifiers and keyUp miss.
  assert.equal(
    windowTabKey({...input('[', {meta: true}), code: 'BracketLeft'}, 'darwin'),
    null,
  );

  assert.equal(
    windowTabKey({...input(']', {meta: true}), code: 'BracketRight'}, 'darwin'),
    null,
  );

  assert.equal(
    windowTabKey(
      {...input('1', {meta: true, shift: true}), code: 'Digit1'},
      'darwin',
    ),
    null,
  );

  assert.equal(
    windowTabKey({...input('Tab', {control: true}), type: 'keyUp'}, 'darwin'),
    null,
  );
});

test('web tabShortcut matches Slack/Discord workspace and tab shortcuts', () => {
  const ev = (
    o: Partial<{
      key: string;
      code: string;
      metaKey: boolean;
      ctrlKey: boolean;
      altKey: boolean;
      shiftKey: boolean;
    }>,
  ) => ({
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...o,
  });

  assert.deepEqual(tabShortcut(ev({key: 'Tab', ctrlKey: true}), true), {
    kind: 'cycle',
    step: 1,
  });

  assert.deepEqual(
    tabShortcut(ev({key: 'Tab', ctrlKey: true, shiftKey: true}), false),
    {kind: 'cycle', step: -1},
  );

  assert.deepEqual(
    tabShortcut(
      ev({key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true}),
      true,
    ),
    {kind: 'cycle', step: -1},
  );

  assert.deepEqual(
    tabShortcut(
      ev({key: '}', code: 'BracketRight', metaKey: true, shiftKey: true}),
      true,
    ),
    {kind: 'cycle', step: 1},
  );

  assert.deepEqual(
    tabShortcut(ev({key: '2', code: 'Digit2', metaKey: true}), true),
    {kind: 'workspace', index: 2},
  );

  assert.deepEqual(
    tabShortcut(ev({key: '9', code: 'Digit9', ctrlKey: true}), false),
    {kind: 'workspace', index: 9},
  );

  assert.equal(
    tabShortcut(ev({key: '[', code: 'BracketLeft', metaKey: true}), true),
    null,
  );
});
