/**
 * Vim-style navigation's commands and the keys each comes with. Shared: the window runs them, and the host names them
 * in the schema it writes beside the user's keymap file.
 */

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

/** Every command and its keys. The one place bindings are defined; the user's `keymap.json` changes them from here. */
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
