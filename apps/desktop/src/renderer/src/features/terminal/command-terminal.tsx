import {FitAddon} from '@xterm/addon-fit';
import {Terminal} from '@xterm/xterm';

import '@xterm/xterm/css/xterm.css';
import {useEffect, useMemo, useRef} from 'react';

import {subscribeTheme} from '@/lib/theme';

import {terminalLook} from './xterm-style';

/** Taller output scrolls inside the terminal; shorter output is shown whole. */
const MAX_ROWS = 24;
/** The status run_command appends to its output: "\n\n[exit code 0]" or "\n\n[timed out]". */
const STATUS = /\n*\[(exit code (-?\d+)|timed out)\]\s*$/;

const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const CYAN = '\x1b[36m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';
const HIDE_CURSOR = '\x1b[?25l';

/** What the terminal shows: the prompt and command, what it printed, and how it ended once it has. */
function screen(
  command: string,
  cwd: string | undefined,
  output: string,
  running: boolean,
  failed: boolean | undefined,
): string {
  const prompt = `${cwd ? `${CYAN}${cwd}${RESET} ` : ''}${GREEN}$${RESET} `;
  // A multi-line command continues on "> " lines, as a shell echoes it.
  let text =
    prompt +
    BOLD +
    command.replace(/\n/g, `${RESET}\n${DIM}>${RESET} ${BOLD}`) +
    RESET;

  const match = running ? null : STATUS.exec(output);
  const body = (match ? output.slice(0, match.index) : output).replace(
    /\s+$/,
    '',
  );

  // A blank line sets the output apart from the command, which can run to several wrapped lines.
  if (body === '(no output)') text += `\n\n${DIM}(no output)${RESET}`;
  else if (body) text += `\n\n${body}`;

  if (match) {
    text += `\n\n${(failed ?? match[2] === undefined) ? RED : DIM}[${match[1]}]${RESET}`;
  }

  // No trailing newline: the hidden cursor stays on the last line, so the terminal's height ends there too.
  return text;
}

/** Sets the columns to the width it's shown at and the rows to the lines in use, up to MAX_ROWS. */
function fitToContent(t: Terminal, fit: FitAddon): void {
  const dims = fit.proposeDimensions();
  if (!dims || !Number.isFinite(dims.cols) || dims.cols < 1) return;
  if (dims.cols !== t.cols) t.resize(dims.cols, t.rows);
  const buffer = t.buffer.active;
  let last = buffer.length - 1;
  while (last > 0 && !buffer.getLine(last)?.translateToString(true).trim())
    last--;
  const rows = Math.max(1, Math.min(MAX_ROWS, last + 1));
  if (rows !== t.rows) t.resize(t.cols, rows);
}

/**
 * A run_command call in the transcript, in the same xterm as the Terminal tab: the command at a prompt, then its
 * output, with any colours it printed, and the exit status. View-only; it follows the output while the command runs.
 */
export function CommandTerminal({
  command,
  cwd,
  output,
  running,
  failed,
}: {
  command: string;
  cwd?: string;
  output: string;
  running: boolean;
  /** Whether the call failed, which colours the status; by default only a timeout counts, since the exit code is the command's own result. */
  failed?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef<{t: Terminal; fit: FitAddon; written: string} | null>(
    null,
  );

  const text = useMemo(
    () => screen(command, cwd, output, running, failed),
    [command, cwd, output, running, failed],
  );

  useEffect(() => {
    const el = host.current!;
    const t = new Terminal({
      ...terminalLook(),
      rows: MAX_ROWS,
      disableStdin: true,
      convertEol: true,
      cursorBlink: false,
      cursorInactiveStyle: 'none',
      scrollback: 5_000,
    });

    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el);
    const offTheme = subscribeTheme(() => {
      t.options.theme = terminalLook().theme;
    });

    // Columns first, so the output wraps once at the width it's shown at.
    fitToContent(t, fit);
    // The page scrolls past the terminal unless there's output above or below to scroll to.
    t.attachCustomWheelEventHandler(e => {
      const {baseY, viewportY} = t.buffer.active;
      if (baseY === 0) return false;

      return e.deltaY < 0 ? viewportY > 0 : viewportY < baseY;
    });

    state.current = {t, fit, written: ''};
    const observer = new ResizeObserver(() => fitToContent(t, fit));
    observer.observe(el);

    return () => {
      observer.disconnect();
      offTheme();
      t.dispose();
      state.current = null;
    };
  }, []);

  // While running the output only grows, so just the new part is written; anything else starts the screen over.
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    const {t, fit} = s;

    if (text.startsWith(s.written)) {
      t.write(
        (s.written ? '' : HIDE_CURSOR) + text.slice(s.written.length),
        () => fitToContent(t, fit),
      );
    } else {
      t.reset();
      t.write(HIDE_CURSOR + text, () => fitToContent(t, fit));
    }

    s.written = text;
  }, [text]);

  return (
    <div className="overflow-hidden rounded-(--radius-card) border border-hairline bg-code-bg px-3.5 py-3">
      <div ref={host} />
    </div>
  );
}
