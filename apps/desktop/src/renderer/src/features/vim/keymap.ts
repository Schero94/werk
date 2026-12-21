/**
 * Vim-style navigation's rules, kept free of the DOM so they can be tested: which mode a focused element puts the
 * keyboard in, how a key press is named, and which command a run of keys stands for where the keyboard is.
 */
import type {KeymapOp} from '@n8n-werk/protocol/host-api/ipc';

/** Normal mode moves around; insert mode leaves every key to what's being typed in. */
export type VimMode = 'normal' | 'insert';

/** The parts of the window the keyboard moves between. */
export type NavRegion = 'sidebar' | 'transcript' | 'composer' | 'panel';

export type Direction = 'left' | 'down' | 'up' | 'right';

/**
 * Where a binding applies. `anywhere` also holds while typing in a plain field, so a pane can be left without going
 * to normal mode first; `composer` is insert mode in the composer; the rest are normal mode, by where the keyboard is.
 */
export type VimContext =
  | 'anywhere'
  | 'composer'
  | 'normal'
  | 'sidebar'
  | 'transcript';

export interface VimBinding {
  /** Each a run of key names separated by spaces, as `keyToken` names them: `j`, `G`, `C-d`, `g g`, `Space Space`. */
  readonly keys: readonly string[];
  readonly when: VimContext;
  /** What it does, for the hint shown while a run of keys is half typed. */
  readonly label: string;
}

/** Every command and its keys. The one place bindings are defined; the user's `keymap.ts` changes them from here. */
export const DEFAULT_KEYMAP = {
  'mode.normal': {keys: ['Esc', 'j k'], when: 'composer', label: 'Normal mode'},
  'mode.insert': {
    keys: ['i', 'a', 'o', 'A'],
    when: 'normal',
    label: 'Write a message',
  },
  'pane.left': {keys: ['C-h'], when: 'anywhere', label: 'Pane to the left'},
  'pane.down': {keys: ['C-j'], when: 'anywhere', label: 'Pane below'},
  'pane.up': {keys: ['C-k'], when: 'anywhere', label: 'Pane above'},
  'pane.right': {keys: ['C-l'], when: 'anywhere', label: 'Pane to the right'},
  'thread.previous': {
    keys: ['H', 'Space a k'],
    when: 'normal',
    label: 'Previous thread',
  },
  'thread.next': {
    keys: ['L', 'Space a j'],
    when: 'normal',
    label: 'Next thread',
  },
  'thread.new': {keys: ['Space a n'], when: 'normal', label: 'New thread'},
  'thread.switch': {
    keys: ['Space a a'],
    when: 'normal',
    label: 'Switch thread',
  },
  'sidebar.toggle': {
    keys: ['Space a l'],
    when: 'normal',
    label: 'Show or hide the sidebar',
  },
  'palette.open': {
    keys: [':', 'Space Space'],
    when: 'normal',
    label: 'Command palette',
  },
  'file.find': {keys: ['Space f f'], when: 'normal', label: 'Find a file'},
  'terminal.toggle': {keys: ['Space ;'], when: 'normal', label: 'Terminal'},
  'sidebar.down': {keys: ['j'], when: 'sidebar', label: 'Next row'},
  'sidebar.up': {keys: ['k'], when: 'sidebar', label: 'Previous row'},
  'sidebar.first': {keys: ['g g'], when: 'sidebar', label: 'First row'},
  'sidebar.last': {keys: ['G'], when: 'sidebar', label: 'Last row'},
  'sidebar.open': {keys: ['Enter', 'l'], when: 'sidebar', label: 'Open'},
  'sidebar.newThread': {keys: ['n'], when: 'sidebar', label: 'New thread'},
  'scroll.down': {keys: ['j'], when: 'transcript', label: 'Scroll down'},
  'scroll.up': {keys: ['k'], when: 'transcript', label: 'Scroll up'},
  'scroll.halfDown': {
    keys: ['C-d'],
    when: 'transcript',
    label: 'Half a page down',
  },
  'scroll.halfUp': {keys: ['C-u'], when: 'transcript', label: 'Half a page up'},
  'scroll.pageDown': {keys: ['C-f'], when: 'transcript', label: 'A page down'},
  'scroll.pageUp': {keys: ['C-b'], when: 'transcript', label: 'A page up'},
  'scroll.top': {keys: ['g g'], when: 'transcript', label: 'Top'},
  'scroll.bottom': {keys: ['G'], when: 'transcript', label: 'Bottom'},
} as const satisfies Record<string, VimBinding>;

export type VimCommand = keyof typeof DEFAULT_KEYMAP;
export type VimKeymap = Readonly<Record<VimCommand, VimBinding>>;

/**
 * How quickly the keys of a run typed in a field (`j k` in the composer) must follow each other, in ms. Slower than
 * that they're just the letters. Kept short, so only the two keys pressed together as one gesture leave the composer
 * and the same letters typed at a writing pace stay text.
 */
export const TYPED_RUN_MS = 150;

/** Whether a key types something in a field: a character, or a space. */
const isTypedKey = (token: string): boolean =>
  token.length === 1 || token === 'Space';

/** What a run of keys has typed in a field, to be taken back when the run turns out to be a command. */
const typedText = (keys: string): string =>
  keys
    .split(' ')
    .filter(isTypedKey)
    .map(token => (token === 'Space' ? ' ' : token))
    .join('');

/**
 * Why keys can't be given to a command, or null when they can. Commands that work while typing (`anywhere`, and the
 * composer's) would take a key that types from every field: there, a binding starts with Ctrl, or is a run of two
 * characters or more, which are typed and taken back only when the run is complete.
 */
function keysProblem(keys: string, when: VimContext): string | null {
  const tokens = keys.split(' ');
  if (!isTypedKey(tokens[0] ?? '')) return null;

  if (when === 'anywhere')
    return `'${tokens[0]}' is typed in text fields; start it with Ctrl, like 'C-${tokens[0]}'`;

  if (when === 'composer' && (tokens.length < 2 || !tokens.every(isTypedKey)))
    return `'${keys}' would stop being typed in the composer; use Ctrl, or a run of characters like 'j k'`;

  return null;
}

const isCommand = (id: string): id is VimCommand =>
  Object.hasOwn(DEFAULT_KEYMAP, id);

/**
 * The default keymap after the user's `keymap.ts`, its calls applied in order. `map` gives a command more keys and
 * takes them from whatever else they ran in the same place, so the new meaning is the only one there (`j` in the
 * sidebar stays the sidebar's when `j` on the transcript is given away). `unmap` takes keys from one command, or from
 * every command. A call naming a command there isn't is skipped, and said in `problems`.
 */
export function applyKeymapOps(ops: readonly KeymapOp[]): {
  keymap: VimKeymap;
  problems: string[];
} {
  const keymap: Record<VimCommand, VimBinding> = {...DEFAULT_KEYMAP};
  const problems: string[] = [];
  const ids = Object.keys(keymap) as VimCommand[];

  const drop = (id: VimCommand, keys: string) => {
    if (!keymap[id].keys.includes(keys)) return;
    keymap[id] = {
      ...keymap[id],
      keys: keymap[id].keys.filter(k => k !== keys),
    };
  };

  for (const {op, keys, command} of ops) {
    if (command === undefined) {
      for (const id of ids) drop(id, keys);
      continue;
    }

    if (!isCommand(command)) {
      problems.push(`${op}('${keys}', '${command}'): no such command`);
      continue;
    }

    if (op === 'unmap') {
      drop(command, keys);
      continue;
    }

    const {when} = keymap[command];
    const problem = keysProblem(keys, when);

    if (problem) {
      problems.push(`map('${keys}', '${command}'): ${problem}`);
      continue;
    }

    for (const id of ids)
      if (id !== command && keymap[id].when === when) drop(id, keys);

    if (!keymap[command].keys.includes(keys))
      keymap[command] = {
        ...keymap[command],
        keys: [...keymap[command].keys, keys],
      };
  }

  return {keymap, problems};
}

/**
 * `keymap.d.ts`, written beside the user's `keymap.ts` so their editor completes the commands and checks the calls.
 * The names are this table's, so it's written from it, and again when a version of the app changes them.
 */
export function keymapTypes(): string {
  const commands = Object.entries(DEFAULT_KEYMAP).map(
    ([id, binding]) =>
      `  /** ${binding.label}. Its own keys: ${binding.keys.join(', ')} (${binding.when}). */\n  | '${id}'`,
  );

  return [
    '/** What a key can run in Vim-style navigation. */',
    'type VimCommand =',
    `${commands.join('\n')};`,
    '',
    "/** Gives a command more keys: `map('Space p', 'palette.open')`. They stop running what they ran there before. */",
    'declare function map(keys: string, command: VimCommand): void;',
    '',
    "/** Takes keys away: from every command, `unmap('H')`, or from one, `unmap('o', 'mode.insert')`. */",
    'declare function unmap(keys: string, command?: VimCommand): void;',
    '',
    '/** The computer this runs on, for keys that differ between them. */',
    "declare const platform: 'darwin' | 'win32' | 'linux';",
    '',
  ].join('\n');
}

/**
 * The `keymap.ts` every user of Vim-style navigation has from the first time it's on: how it's written, every
 * command with its keys, and no change made.
 */
export function keymapStarter(): string {
  const width = Math.max(...Object.keys(DEFAULT_KEYMAP).map(id => id.length));

  const rows = Object.entries(DEFAULT_KEYMAP).map(
    ([id, binding]) =>
      ` *   ${id.padEnd(width)} ${binding.keys.join(', ').padEnd(18)} ${binding.label} (${binding.when})`,
  );

  return [
    '/// <reference path="./keymap.d.ts" />',
    '/*',
    " * Your keys for n8n Loop's Vim-style navigation, over its own. Saving this file changes them straight away.",
    ' *',
    ' *   map(keys, command)     gives a command more keys; they stop running what they ran there before',
    ' *   unmap(keys)            takes keys away from every command',
    ' *   unmap(keys, command)   takes them away from one',
    " *   platform               'darwin', 'win32' or 'linux'",
    ' *',
    " * Keys are written as they're pressed, with a space between them: 'j', 'G', 'C-d' (Ctrl+d), 'g g', 'Space a n',",
    " * 'Esc', 'Enter'. Commands that work while typing (pane.*, mode.normal) take keys that start with Ctrl, or a run",
    " * of characters typed quickly, like 'j k'. This is a script, run on its own: it can't import anything.",
    ' *',
    ' * The commands, their keys as they come, and where they work. keymap.d.ts, beside this file, lists the ones of',
    " * the version of n8n Loop you're running:",
    ...rows,
    ' */',
    '',
    '// For example:',
    "// map(';', 'palette.open');            // ; opens the palette, as : does",
    "// map('C-n', 'sidebar.toggle');        // Ctrl+n shows and hides the sidebar",
    "// map('Space f b', 'thread.switch');   // Space f b lists the threads, like buffers",
    "// unmap('o', 'mode.insert');           // o no longer starts a message",
    '',
  ].join('\n');
}

type KeyLike = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
>;

const MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Dead',
  'Process',
  'Unidentified',
]);

/** The keys a binding names by a word, where the event gives something harder to read. */
const KEY_NAMES: Readonly<Record<string, string>> = {
  ' ': 'Space',
  Escape: 'Esc',
};

/**
 * A key press's name in a binding: the character it types (`j`, `G`, `:`), `Space`, `Esc`, `Enter`, and `C-` before
 * it with Ctrl held. Null for what's never bound here: a modifier alone, or a Cmd or Alt chord, which are the app's.
 */
export function keyToken(e: KeyLike): string | null {
  if (e.metaKey || e.altKey || MODIFIER_KEYS.has(e.key)) return null;
  const name = KEY_NAMES[e.key] ?? e.key;
  if (!e.ctrlKey) return name;
  const key = name.length === 1 ? name.toLowerCase() : name;

  return e.shiftKey ? `C-S-${key}` : `C-${key}`;
}

/** What `focusKind` asks of the element with the keyboard; an element, or a stand-in for one in a test. */
interface TargetLike {
  closest?: (selector: string) => unknown;
}

/** Keep every key: a terminal's and an editor's are their own (Ctrl+L clears a shell), a frame's never get here. */
const OWN_KEYS = '.xterm, .monaco-editor, iframe, webview';
/** Over the window with keys of its own: a dialog (the palette), a menu, a picker's list. */
const OVERLAY =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

const TYPING =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/**
 * What the element with the keyboard does with keys: `own` and `overlay` keep them all, `typing` takes letters as
 * text, and `free` takes none, which is normal mode.
 */
export function focusKind(
  target: TargetLike | null,
): 'own' | 'overlay' | 'typing' | 'free' {
  if (typeof target?.closest !== 'function') return 'free';
  if (target.closest(OWN_KEYS)) return 'own';
  if (target.closest(OVERLAY)) return 'overlay';
  if (target.closest(TYPING)) return 'typing';

  return 'free';
}

export const modeOf = (target: TargetLike | null): VimMode =>
  focusKind(target) === 'free' ? 'normal' : 'insert';

/**
 * The contexts whose bindings apply, the most specific first. Normal mode outside the sidebar and the panel scrolls
 * the transcript; in a terminal, an editor or a dialog nothing applies.
 */
export function contextsFor(
  target: TargetLike | null,
  region: NavRegion | null,
): VimContext[] {
  const kind = focusKind(target);
  if (kind === 'own' || kind === 'overlay') return [];
  if (kind === 'typing')
    return region === 'composer' ? ['composer', 'anywhere'] : ['anywhere'];
  if (region === 'sidebar') return ['sidebar', 'normal', 'anywhere'];
  if (region === 'panel') return ['normal', 'anywhere'];

  return ['transcript', 'normal', 'anywhere'];
}

export type KeyMatch =
  | {kind: 'run'; command: VimCommand}
  /** The start of a longer binding: `keys` is what's typed so far. */
  | {kind: 'pending'; keys: string}
  | {kind: 'none'};

/**
 * What `token` means after the keys in `pending` (empty when it starts a run). A binding it completes runs, the one
 * from the most specific context when several share the keys; else it waits when a longer binding starts this way.
 */
export function matchKeys(
  keymap: VimKeymap,
  contexts: readonly VimContext[],
  pending: string,
  token: string,
): KeyMatch {
  const typed = pending ? `${pending} ${token}` : token;
  const ids = Object.keys(keymap) as VimCommand[];

  for (const context of contexts) {
    const command = ids.find(
      id => keymap[id].when === context && keymap[id].keys.includes(typed),
    );

    if (command) return {kind: 'run', command};
  }

  const longer = ids.some(
    id =>
      contexts.includes(keymap[id].when) &&
      keymap[id].keys.some(keys => keys.startsWith(`${typed} `)),
  );

  return longer ? {kind: 'pending', keys: typed} : {kind: 'none'};
}

/** A run of keys under way. */
export interface KeyRun {
  /** The keys of a longer binding typed so far, e.g. `Space a`; empty when none is under way. */
  readonly keys: string;
  /** How many of them were let through into the field being typed in, to be taken back if the run completes. */
  readonly typed: number;
  /** When the last of them was pressed, in ms. */
  readonly at: number;
}

export const NO_RUN: KeyRun = {keys: '', typed: 0, at: 0};

export type KeyStep =
  /**
   * Take the key and run the command, after taking back what `untype` says the run typed. `completes` is whether it
   * ends a run of two or more keys, rather than a single key read on its own (after a run it ended was dropped too).
   */
  | {kind: 'run'; command: VimCommand; untype: string; completes: boolean}
  /** The start of a longer binding; `take` is false for a key that's typed in a field meanwhile. */
  | {kind: 'pending'; run: KeyRun; take: boolean}
  /** No command; `take` drops the key with the run it ended. */
  | {kind: 'none'; take: boolean};

/**
 * What a key press does after the run in `from`, at `now`. In normal mode a run waits for its next key, and one
 * that leads nowhere is dropped with its last key, as in Vim. In a field (`typing`) nothing typed is ever lost: a
 * run's characters are typed as they come and taken back only when it completes, a key that ends it is typed as usual
 * and may start a run of its own, and a run left for longer than `TYPED_RUN_MS` is just text. Where nothing is bound
 * (a dialog, a terminal) every key is left alone, whatever was under way.
 */
export function readKey(
  keymap: VimKeymap,
  contexts: readonly VimContext[],
  from: KeyRun,
  token: string,
  now: number,
  typing: boolean,
): KeyStep {
  if (contexts.length === 0) return {kind: 'none', take: false};

  if (from.keys && typing && from.typed > 0 && now - from.at > TYPED_RUN_MS)
    return readKey(keymap, contexts, NO_RUN, token, now, typing);

  const match = matchKeys(keymap, contexts, from.keys, token);

  if (match.kind === 'pending') {
    // Only a run that's all typing keys so far is typed as it comes; one started with a taken key (`C-q a b`) takes
    // the rest too, as in normal mode, so nothing typed is left behind in the field.
    const allTyped =
      from.typed === (from.keys ? from.keys.split(' ').length : 0);

    const typed = typing && allTyped && isTypedKey(token);

    return {
      kind: 'pending',
      run: {keys: match.keys, typed: from.typed + (typed ? 1 : 0), at: now},
      take: !typed,
    };
  }

  if (match.kind === 'run')
    return {
      kind: 'run',
      command: match.command,
      untype: from.typed > 0 ? typedText(from.keys) : '',
      completes: from.keys !== '',
    };

  if (from.keys && typing)
    return readKey(keymap, contexts, NO_RUN, token, now, typing);

  return {kind: 'none', take: Boolean(from.keys)};
}

/** What can follow the keys in `pending`, for the hint: the keys still to press and what they do. */
export function hintsFor(
  keymap: VimKeymap,
  contexts: readonly VimContext[],
  pending: string,
): {keys: string; label: string}[] {
  if (!pending) return [];
  const hints: {keys: string; label: string}[] = [];

  for (const binding of Object.values(keymap)) {
    if (!contexts.includes(binding.when)) continue;

    for (const keys of binding.keys)
      if (keys.startsWith(`${pending} `))
        hints.push({
          keys: keys.slice(pending.length + 1),
          label: binding.label,
        });
  }

  return hints;
}

/** Which regions are on screen to move to; the panel by where it's docked. */
export interface NavLayout {
  sidebar: boolean;
  composer: boolean;
  panel: 'right' | 'bottom' | null;
}

/**
 * The region next to `from` in a direction, or null at the window's edge. The sidebar is on the left, the composer
 * under the transcript, and the panel on the right or along the bottom.
 */
export function neighbour(
  from: NavRegion,
  direction: Direction,
  layout: NavLayout,
): NavRegion | null {
  const sidebar = layout.sidebar ? 'sidebar' : null;
  const composer = layout.composer ? 'composer' : null;
  const right = layout.panel === 'right' ? 'panel' : null;
  const bottom = layout.panel === 'bottom' ? 'panel' : null;

  const map: Record<NavRegion, Partial<Record<Direction, NavRegion | null>>> = {
    sidebar: {right: 'transcript'},
    transcript: {left: sidebar, right, down: composer ?? bottom},
    composer: {left: sidebar, right, up: 'transcript', down: bottom},
    panel: bottom
      ? {left: sidebar, up: composer ?? 'transcript'}
      : {left: 'transcript'},
  };

  return map[from][direction] ?? null;
}
