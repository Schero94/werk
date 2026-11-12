import type {ITerminalOptions, ITheme} from '@xterm/xterm';

import {codeFont, cssColor} from '@/lib/code-style';

/**
 * The code surface's colours, so the terminal reads like the app's other code views. Opaque on purpose: xterm's
 * stylesheet paints black behind a transparent theme. Red and green are the diff inks, so `git diff` here matches
 * the Changes page; each mode supplies a readable ANSI palette.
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
    black: cssColor('--ansi-black'),
    red: cssColor('--color-diff-delete-ink'),
    green: cssColor('--color-diff-insert-ink'),
    yellow: cssColor('--ansi-yellow'),
    blue: cssColor('--ansi-blue'),
    magenta: cssColor('--ansi-magenta'),
    cyan: cssColor('--ansi-cyan'),
    white: cssColor('--ansi-white'),
    brightBlack: cssColor('--ansi-bright-black'),
    brightRed: cssColor('--ansi-bright-red'),
    brightGreen: cssColor('--ansi-bright-green'),
    brightYellow: cssColor('--ansi-bright-yellow'),
    brightBlue: cssColor('--ansi-bright-blue'),
    brightMagenta: cssColor('--ansi-bright-magenta'),
    brightCyan: cssColor('--ansi-bright-cyan'),
    brightWhite: cssColor('--ansi-bright-white'),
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
