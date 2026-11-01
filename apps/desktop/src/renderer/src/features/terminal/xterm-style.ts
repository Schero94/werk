import type {ITerminalOptions, ITheme} from '@xterm/xterm';

import {codeFont, cssColor} from '@/lib/code-style';

/**
 * The code surface's colours, so the terminal reads like the app's other code views. Opaque on purpose: xterm's
 * stylesheet paints black behind a transparent theme. Red and green are the diff inks, so `git diff` here matches
 * the Changes page; the rest of the ANSI palette stays readable on the light background.
 */
function codeTerminalTheme(): ITheme {
  const background = cssColor('--color-code-bg');
  const ink = cssColor('--color-body-strong');

  return {
    background,
    foreground: ink,
    cursor: ink,
    cursorAccent: background,
    selectionBackground: cssColor('--color-selection'),
    black: '#2e3436',
    red: cssColor('--color-diff-delete-ink'),
    green: cssColor('--color-diff-insert-ink'),
    yellow: '#a36b00',
    blue: '#1a5fb4',
    magenta: '#8f3fa8',
    cyan: '#0e7c86',
    white: '#8a8a85',
    brightBlack: '#5e5c64',
    brightRed: '#e01b24',
    brightGreen: '#2ea043',
    brightYellow: '#b88600',
    brightBlue: '#2a7bde',
    brightMagenta: '#a347ba',
    brightCyan: '#1597a3',
    brightWhite: '#3d3d3a',
  };
}

/**
 * The look every xterm in the app shares, the Terminal tab and the transcript's run_command calls alike: the code
 * type style (xterm takes line height as a multiple of the size) and the code surface's colours.
 */
export function terminalLook(): Pick<
  ITerminalOptions,
  'fontFamily' | 'fontSize' | 'lineHeight' | 'theme'
> {
  const font = codeFont();

  return {
    fontFamily: font.family,
    fontSize: font.size,
    lineHeight: font.lineHeight / font.size,
    theme: codeTerminalTheme(),
  };
}
