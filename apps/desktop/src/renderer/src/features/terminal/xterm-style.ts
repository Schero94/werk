import type {ITerminalOptions, ITheme} from '@xterm/xterm';

import {cssColor, terminalFont} from '@/lib/code-style';
import {
  getTerminalSettings,
  resolveTerminalFontFamily,
} from '@/lib/terminal-settings';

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
 * The look every xterm in the app shares, the Terminal tab and the transcript's run_command calls alike: the active
 * theme's terminal/code tokens with any user overrides from Settings -> Terminal layered on top.
 */
export function terminalLook(): Pick<
  ITerminalOptions,
  | 'allowProposedApi'
  | 'fontFamily'
  | 'fontSize'
  | 'lineHeight'
  | 'minimumContrastRatio'
  | 'theme'
> {
  const theme = terminalFont();
  const user = getTerminalSettings();

  return {
    allowProposedApi: true,
    fontFamily: resolveTerminalFontFamily(user.fontFamily, theme.family),
    fontSize: user.fontSize ?? theme.size,
    lineHeight: user.lineHeight ?? theme.lineHeight / theme.size,
    minimumContrastRatio: 4.5,
    theme: codeTerminalTheme(),
  };
}

/** Full xterm options for interactive Terminal tabs: `terminalLook()` plus cursor and behavior preferences. */
export function terminalOptions(): Pick<
  ITerminalOptions,
  | 'allowProposedApi'
  | 'fontFamily'
  | 'fontSize'
  | 'lineHeight'
  | 'minimumContrastRatio'
  | 'theme'
  | 'cursorStyle'
  | 'cursorBlink'
  | 'macOptionClickForcesSelection'
  | 'macOptionIsMeta'
  | 'scrollOnUserInput'
  | 'scrollback'
> {
  const user = getTerminalSettings();

  return {
    ...terminalLook(),
    cursorStyle: user.cursorStyle,
    cursorBlink: user.cursorBlink,
    macOptionClickForcesSelection: true,
    macOptionIsMeta: user.macOptionIsMeta,
    scrollOnUserInput: true,
    scrollback: user.scrollback,
  };
}
