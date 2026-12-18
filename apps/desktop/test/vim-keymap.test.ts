import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  applyKeymapOps,
  contextsFor,
  DEFAULT_KEYMAP,
  focusKind,
  hintsFor,
  keymapStarter,
  keymapTypes,
  keyToken,
  matchKeys,
  modeOf,
  neighbour,
  type VimContext,
  type VimKeymap,
} from '../src/renderer/src/features/vim/keymap.ts';

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  ({
    key: k,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  }) as KeyboardEvent;

/** A stand-in for an element inside whatever a selector with `marker` in it matches. */
const inside = (marker: string) => ({
  closest: (selector: string) => (selector.includes(marker) ? {} : null),
});

const plain = inside('nothing matches this');
const composer = inside('[contenteditable]');
const input = inside('input');
const terminal = inside('.xterm');
const editor = inside('.monaco-editor');
const frame = inside('iframe');
const dialog = inside('[role="dialog"]');

const TRANSCRIPT: VimContext[] = ['transcript', 'normal', 'anywhere'];
const SIDEBAR: VimContext[] = ['sidebar', 'normal', 'anywhere'];

/** The command a run of keys ends in, typed one key at a time; the last match when it never completes. */
function type(
  keys: string,
  contexts: VimContext[],
  keymap: VimKeymap = DEFAULT_KEYMAP,
) {
  let pending = '';
  let result: string = 'none';

  for (const token of keys.split(' ')) {
    const match = matchKeys(keymap, contexts, pending, token);
    pending = match.kind === 'pending' ? match.keys : '';
    result = match.kind === 'run' ? match.command : match.kind;
  }

  return result;
}

test('a key press is named as bindings write it', () => {
  assert.equal(keyToken(key('j')), 'j');
  assert.equal(keyToken(key('G', {shiftKey: true})), 'G');
  assert.equal(keyToken(key(':', {shiftKey: true})), ':');
  assert.equal(keyToken(key(' ')), 'Space');
  assert.equal(keyToken(key('Escape')), 'Esc');
  assert.equal(keyToken(key('Enter')), 'Enter');
  assert.equal(keyToken(key('d', {ctrlKey: true})), 'C-d');
  // Caps lock or a layout that sends the capital still names the chord by its letter.
  assert.equal(keyToken(key('H', {ctrlKey: true})), 'C-h');
  assert.equal(keyToken(key('H', {ctrlKey: true, shiftKey: true})), 'C-S-h');
});

test("modifiers alone and the app's own chords have no name", () => {
  assert.equal(keyToken(key('Shift', {shiftKey: true})), null);
  assert.equal(keyToken(key('Control', {ctrlKey: true})), null);
  assert.equal(keyToken(key('k', {metaKey: true})), null);
  assert.equal(keyToken(key('n', {altKey: true})), null);
  // A dead key, or one an input method is composing with.
  assert.equal(keyToken(key('Dead')), null);
  assert.equal(keyToken(key('Process')), null);
});

test('typing anywhere is insert mode, and the rest is normal mode', () => {
  assert.equal(modeOf(null), 'normal');
  assert.equal(modeOf(plain), 'normal');

  for (const target of [composer, input, terminal, editor, frame, dialog])
    assert.equal(modeOf(target), 'insert');

  assert.equal(modeOf(inside('textarea')), 'insert');
  assert.equal(modeOf(inside('[role="textbox"]')), 'insert');
  assert.equal(modeOf(inside('webview')), 'insert');
});

test('what holds the keyboard decides who gets the keys', () => {
  assert.equal(focusKind(plain), 'free');
  assert.equal(focusKind(composer), 'typing');
  assert.equal(focusKind(terminal), 'own');
  assert.equal(focusKind(editor), 'own');
  assert.equal(focusKind(dialog), 'overlay');
  assert.equal(focusKind(inside('[role="menu"]')), 'overlay');

  // A terminal's own field is a textarea: the terminal still comes first.
  assert.equal(
    focusKind({closest: (s: string) => /xterm|textarea/.test(s) && {}}),
    'own',
  );
});

test('nothing is bound in a terminal, an editor, a frame or a dialog', () => {
  for (const target of [terminal, editor, frame, dialog]) {
    assert.deepEqual(contextsFor(target, 'transcript'), []);
    assert.equal(type('C-l', contextsFor(target, null)), 'none');
    assert.equal(type('j', contextsFor(target, null)), 'none');
  }
});

test('letters are text while typing; only pane keys and Escape are commands', () => {
  const inComposer = contextsFor(composer, 'composer');
  assert.deepEqual(inComposer, ['composer', 'anywhere']);

  for (const letter of ['j', 'k', 'H', 'L', 'i', 'n', 'y', ':', 'G', 'Space'])
    assert.equal(type(letter, inComposer), 'none');

  assert.equal(type('Esc', inComposer), 'mode.normal');
  assert.equal(type('C-k', inComposer), 'pane.up');
  assert.equal(type('C-h', inComposer), 'pane.left');

  // Another field (a rename, the approval card's note) keeps its own Escape.
  const inField = contextsFor(input, 'sidebar');
  assert.deepEqual(inField, ['anywhere']);
  assert.equal(type('Esc', inField), 'none');
  assert.equal(type('j', inField), 'none');
  assert.equal(type('C-l', inField), 'pane.right');
});

test('normal mode has the transcript keys and the keys that work everywhere', () => {
  const contexts = contextsFor(plain, 'transcript');
  assert.deepEqual(contexts, TRANSCRIPT);
  assert.equal(type('j', contexts), 'scroll.down');
  assert.equal(type('k', contexts), 'scroll.up');
  assert.equal(type('C-d', contexts), 'scroll.halfDown');
  assert.equal(type('C-u', contexts), 'scroll.halfUp');
  assert.equal(type('g g', contexts), 'scroll.top');
  assert.equal(type('G', contexts), 'scroll.bottom');
  assert.equal(type('H', contexts), 'thread.previous');
  assert.equal(type('L', contexts), 'thread.next');
  assert.equal(type(':', contexts), 'palette.open');
  assert.equal(type('C-j', contexts), 'pane.down');

  for (const letter of ['i', 'a', 'o', 'A'])
    assert.equal(type(letter, contexts), 'mode.insert');

  // With nothing in focus at all, the keys are the transcript's too.
  assert.deepEqual(contextsFor(null, null), TRANSCRIPT);
  // Escape in normal mode is left to whatever wants it.
  assert.equal(type('Esc', contexts), 'none');
});

test('the sidebar has its own j, k, gg, G, l and n', () => {
  const contexts = contextsFor(plain, 'sidebar');
  assert.deepEqual(contexts, SIDEBAR);
  assert.equal(type('j', contexts), 'sidebar.down');
  assert.equal(type('k', contexts), 'sidebar.up');
  assert.equal(type('g g', contexts), 'sidebar.first');
  assert.equal(type('G', contexts), 'sidebar.last');
  assert.equal(type('Enter', contexts), 'sidebar.open');
  assert.equal(type('l', contexts), 'sidebar.open');
  assert.equal(type('n', contexts), 'sidebar.newThread');
  assert.equal(type('L', contexts), 'thread.next');
  // The transcript's pages and half pages aren't the sidebar's.
  assert.equal(type('C-d', contexts), 'none');
  assert.equal(type('C-f', contexts), 'none');
  assert.equal(type('C-f', TRANSCRIPT), 'scroll.pageDown');
  assert.equal(type('C-b', TRANSCRIPT), 'scroll.pageUp');
});

test('the panel keeps its own letters and has the keys that work everywhere', () => {
  const contexts = contextsFor(plain, 'panel');
  assert.equal(type('j', contexts), 'none');
  assert.equal(type('C-h', contexts), 'pane.left');
  assert.equal(type('Space Space', contexts), 'palette.open');
});

test('a longer binding waits for its next key', () => {
  assert.deepEqual(matchKeys(DEFAULT_KEYMAP, TRANSCRIPT, '', 'g'), {
    kind: 'pending',
    keys: 'g',
  });

  assert.deepEqual(matchKeys(DEFAULT_KEYMAP, TRANSCRIPT, '', 'Space'), {
    kind: 'pending',
    keys: 'Space',
  });

  assert.deepEqual(matchKeys(DEFAULT_KEYMAP, TRANSCRIPT, 'Space', 'a'), {
    kind: 'pending',
    keys: 'Space a',
  });

  assert.equal(type('Space Space', TRANSCRIPT), 'palette.open');
  assert.equal(type('Space a j', TRANSCRIPT), 'thread.next');
  assert.equal(type('Space a k', TRANSCRIPT), 'thread.previous');
  assert.equal(type('Space a n', TRANSCRIPT), 'thread.new');
  assert.equal(type('Space a a', TRANSCRIPT), 'thread.switch');
  assert.equal(type('Space a l', TRANSCRIPT), 'sidebar.toggle');
  assert.equal(type('Space a l', SIDEBAR), 'sidebar.toggle');
  assert.equal(type('Space f f', TRANSCRIPT), 'file.find');
  assert.equal(type('Space ;', TRANSCRIPT), 'terminal.toggle');
  // A run that leads nowhere ends; its last key doesn't start another.
  assert.equal(type('g j', TRANSCRIPT), 'none');
  assert.equal(type('Space z', TRANSCRIPT), 'none');
});

test('the hint lists what can follow the keys typed so far', () => {
  assert.deepEqual(hintsFor(DEFAULT_KEYMAP, TRANSCRIPT, ''), []);
  assert.deepEqual(hintsFor(DEFAULT_KEYMAP, TRANSCRIPT, 'g'), [
    {keys: 'g', label: 'Top'},
  ]);

  assert.deepEqual(hintsFor(DEFAULT_KEYMAP, SIDEBAR, 'g'), [
    {keys: 'g', label: 'First row'},
  ]);

  const leader = hintsFor(DEFAULT_KEYMAP, TRANSCRIPT, 'Space');
  assert.deepEqual(
    leader.map(hint => hint.keys),
    ['a k', 'a j', 'a n', 'a a', 'a l', 'Space', 'f f', ';'],
  );

  assert.deepEqual(hintsFor(DEFAULT_KEYMAP, TRANSCRIPT, 'Space a'), [
    {keys: 'k', label: 'Previous thread'},
    {keys: 'j', label: 'Next thread'},
    {keys: 'n', label: 'New thread'},
    {keys: 'a', label: 'Switch thread'},
    {keys: 'l', label: 'Show or hide the sidebar'},
  ]);

  // Nothing follows while typing.
  assert.deepEqual(hintsFor(DEFAULT_KEYMAP, ['composer', 'anywhere'], 'g'), []);
});

test("map adds the user's keys to a command, beside its own", () => {
  const {keymap, problems} = applyKeymapOps([
    {op: 'map', keys: ']', command: 'thread.next'},
    {op: 'map', keys: 'Space p', command: 'palette.open'},
    {op: 'map', keys: ']', command: 'thread.next'},
  ]);

  assert.deepEqual(problems, []);
  assert.deepEqual(keymap['thread.next'].keys, ['L', 'Space a j', ']']);
  assert.equal(keymap['thread.next'].when, 'normal');
  assert.equal(type(']', TRANSCRIPT, keymap), 'thread.next');
  assert.equal(type('L', TRANSCRIPT, keymap), 'thread.next');
  assert.equal(type('Space p', TRANSCRIPT, keymap), 'palette.open');
  assert.equal(type('Space Space', TRANSCRIPT, keymap), 'palette.open');
});

test('mapped keys stop running what they ran in the same place, and only there', () => {
  const {keymap} = applyKeymapOps([
    {op: 'map', keys: 'H', command: 'thread.next'},
    {op: 'map', keys: 'j', command: 'scroll.halfDown'},
  ]);

  assert.equal(type('H', TRANSCRIPT, keymap), 'thread.next');
  assert.deepEqual(keymap['thread.previous'].keys, ['Space a k']);
  assert.equal(type('j', TRANSCRIPT, keymap), 'scroll.halfDown');
  assert.deepEqual(keymap['scroll.down'].keys, []);
  // The sidebar's `j` is another place's, and stays.
  assert.equal(type('j', SIDEBAR, keymap), 'sidebar.down');
});

test('a key given to a command of one place keeps its meaning in the others', () => {
  const {keymap, problems} = applyKeymapOps([
    {op: 'map', keys: 'o', command: 'sidebar.open'},
    {op: 'map', keys: ';', command: 'palette.open'},
    {op: 'map', keys: 'C-n', command: 'sidebar.toggle'},
  ]);

  assert.deepEqual(problems, []);
  assert.equal(type('o', SIDEBAR, keymap), 'sidebar.open');
  assert.equal(type('o', TRANSCRIPT, keymap), 'mode.insert');
  assert.equal(type(';', TRANSCRIPT, keymap), 'palette.open');
  // `;` alone is no start of `Space ;`.
  assert.equal(type('Space ;', TRANSCRIPT, keymap), 'terminal.toggle');
  assert.equal(type('C-n', SIDEBAR, keymap), 'sidebar.toggle');
  // Typing in a field, Ctrl+N is still the field's.
  assert.equal(type('C-n', ['composer', 'anywhere'], keymap), 'none');
});

test('unmap takes keys from one command, or from every one', () => {
  const {keymap} = applyKeymapOps([
    {op: 'unmap', keys: 'o', command: 'mode.insert'},
    {op: 'unmap', keys: 'g g'},
    {op: 'unmap', keys: 'not bound'},
  ]);

  assert.equal(type('o', TRANSCRIPT, keymap), 'none');
  assert.equal(type('i', TRANSCRIPT, keymap), 'mode.insert');
  assert.equal(type('n', SIDEBAR, keymap), 'sidebar.newThread');
  assert.equal(type('g g', TRANSCRIPT, keymap), 'none');
  assert.equal(type('g g', SIDEBAR, keymap), 'none');
  assert.equal(type('G', SIDEBAR, keymap), 'sidebar.last');
});

test('calls are applied in order, and one naming no command is skipped and said', () => {
  const {keymap, problems} = applyKeymapOps([
    {op: 'map', keys: ']', command: 'thread.next'},
    {op: 'map', keys: 'x', command: 'thread.nxt'},
    {op: 'unmap', keys: ']'},
    {op: 'unmap', keys: 'L', command: 'nope'},
  ]);

  assert.deepEqual(keymap['thread.next'].keys, ['L', 'Space a j']);
  assert.equal(type('x', TRANSCRIPT, keymap), 'none');

  assert.deepEqual(problems, [
    "map('x', 'thread.nxt'): no such command",
    "unmap('L', 'nope'): no such command",
  ]);
});

test('no calls is the default keys, which are never written to', () => {
  assert.deepEqual(applyKeymapOps([]).keymap, DEFAULT_KEYMAP);
  applyKeymapOps([{op: 'unmap', keys: 'L'}]);
  assert.deepEqual(DEFAULT_KEYMAP['thread.next'].keys, ['L', 'Space a j']);
});

test('the files a user starts from name every command and change nothing', () => {
  const types = keymapTypes();
  const starter = keymapStarter();

  for (const id of Object.keys(DEFAULT_KEYMAP)) {
    assert.ok(types.includes(`| '${id}'`), `${id} in keymap.d.ts`);
    assert.ok(starter.includes(` ${id} `), `${id} in keymap.ts`);
  }

  assert.match(
    types,
    /declare function map\(keys: string, command: VimCommand\)/,
  );

  assert.match(starter, /^\/\/\/ <reference path="\.\/keymap\.d\.ts" \/>\n/);

  // Every line of the starter is a comment, so a new file leaves the keys as they come.
  const code = starter
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => line.trim() && !line.trim().startsWith('//'));

  assert.deepEqual(code, []);
});

test('panes are found by direction, the panel on the right', () => {
  const layout = {sidebar: true, composer: true, panel: 'right'} as const;
  assert.equal(neighbour('transcript', 'left', layout), 'sidebar');
  assert.equal(neighbour('transcript', 'down', layout), 'composer');
  assert.equal(neighbour('transcript', 'right', layout), 'panel');
  assert.equal(neighbour('transcript', 'up', layout), null);
  assert.equal(neighbour('composer', 'up', layout), 'transcript');
  assert.equal(neighbour('composer', 'left', layout), 'sidebar');
  assert.equal(neighbour('composer', 'right', layout), 'panel');
  assert.equal(neighbour('composer', 'down', layout), null);
  assert.equal(neighbour('sidebar', 'right', layout), 'transcript');
  assert.equal(neighbour('sidebar', 'left', layout), null);
  assert.equal(neighbour('panel', 'left', layout), 'transcript');
  assert.equal(neighbour('panel', 'right', layout), null);
});

test('panes are found by direction, the panel along the bottom', () => {
  const layout = {sidebar: true, composer: true, panel: 'bottom'} as const;
  assert.equal(neighbour('transcript', 'right', layout), null);
  assert.equal(neighbour('transcript', 'down', layout), 'composer');
  assert.equal(neighbour('composer', 'down', layout), 'panel');
  assert.equal(neighbour('panel', 'up', layout), 'composer');
  assert.equal(neighbour('panel', 'left', layout), 'sidebar');

  // A thread that can't be written to has no composer between them.
  const readOnly = {...layout, composer: false};
  assert.equal(neighbour('transcript', 'down', readOnly), 'panel');
  assert.equal(neighbour('panel', 'up', readOnly), 'transcript');
});

test('what is not on screen is not a neighbour', () => {
  const bare = {sidebar: false, composer: false, panel: null};
  assert.equal(neighbour('transcript', 'left', bare), null);
  assert.equal(neighbour('transcript', 'down', bare), null);
  assert.equal(neighbour('transcript', 'right', bare), null);
});
