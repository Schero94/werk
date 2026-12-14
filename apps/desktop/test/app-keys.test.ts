import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  appCommandNav,
  windowKeyPush,
  windowMouseNav,
} from '../src/main/window-keys.ts';
import {isSettingsShortcut} from '../src/renderer/src/app/settings-shortcut.ts';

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

test('Windows app-command maps browser Back and Forward and ignores other commands', () => {
  assert.equal(appCommandNav('browser-backward'), 'back');
  assert.equal(appCommandNav('browser-forward'), 'forward');
  assert.equal(appCommandNav('browser-refresh'), null);
  assert.equal(appCommandNav('media-play-pause'), null);
});
