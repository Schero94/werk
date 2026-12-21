/**
 * Vim-style navigation's commands and the keys they come with, and how the user's keymap changes them. Kept free of
 * the DOM so they can be tested.
 */
import type {KeymapOp} from '@n8n-werk/protocol/host-api/ipc';

import {isTypedKey} from './keys';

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
