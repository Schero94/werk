import {FitAddon} from '@xterm/addon-fit';
import {Terminal} from '@xterm/xterm';

import '@xterm/xterm/css/xterm.css';
import {cn} from 'cn';
import {Maximize2Icon} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {subscribeTheme} from '@/lib/theme';

import {terminalLook} from './xterm-style';

/** Taller output scrolls inside the terminal, showing its latest lines; shorter output is shown whole. */
const MAX_ROWS = 12;
/**
 * The status run_command appends to its output: "\n\n[exit code 0]" or "\n\n[timed out]"; or, for a command left
 * running in the background, how it ended: "[stopped by you]", "[ended when the app closed]".
 */
const STATUS =
  /\n*\[(exit code (-?\d+|null)|timed out|stopped[^\]\n]*|ended when the app closed)\]\s*$/;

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

/**
 * Sets the columns to the width it's shown at and the rows to the lines in use, up to MAX_ROWS, and keeps the latest
 * lines in view; `fill` takes the whole area instead. Returns how many lines are above the view, or null when it can't
 * measure yet.
 */
function fitToContent(
  t: Terminal,
  fit: FitAddon,
  fill: boolean,
): number | null {
  const dims = fit.proposeDimensions();
  if (!dims || !Number.isFinite(dims.cols) || dims.cols < 1) return null;

  if (fill) {
    if (dims.cols !== t.cols || dims.rows !== t.rows)
      t.resize(dims.cols, Math.max(1, dims.rows));

    return 0;
  }

  if (dims.cols !== t.cols) t.resize(dims.cols, t.rows);
  const buffer = t.buffer.active;
  let last = buffer.length - 1;
  while (last > 0 && !buffer.getLine(last)?.translateToString(true).trim())
    last--;
  const rows = Math.max(1, Math.min(MAX_ROWS, last + 1));
  if (rows !== t.rows) t.resize(t.cols, rows);
  t.scrollToBottom();

  return Math.max(0, last + 1 - rows);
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
  fill = false,
  onOpenTab,
}: {
  command: string;
  cwd?: string;
  output: string;
  running: boolean;
  /** Whether the call failed, which colours the status; by default only a timeout counts, since the exit code is the command's own result. */
  failed?: boolean;
  /** Takes the whole area it's in, for the command's own tab, instead of at most MAX_ROWS in the transcript. */
  fill?: boolean;
  /** Opens the output full size in its own tab; absent hides Open in tab. */
  onOpenTab?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef<{t: Terminal; fit: FitAddon; written: string} | null>(
    null,
  );

  // Lines scrolled out above the view, for the note under the terminal.
  const [above, setAbove] = useState(0);

  const refit = useCallback(
    (t: Terminal, fit: FitAddon) => {
      const n = fitToContent(t, fit, fill);
      if (n !== null) setAbove(n);
    },
    [fill],
  );

  const note =
    above > 0
      ? `${running ? 'Latest' : 'Last'} ${MAX_ROWS} lines · ${above} earlier above`
      : running && 'Live';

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

    // Columns first, so the output wraps once at the width it's shown at. Nothing is written yet, so nothing is above.
    fitToContent(t, fit, fill);
    // The page scrolls past the terminal unless there's output above or below to scroll to.
    t.attachCustomWheelEventHandler(e => {
      const {baseY, viewportY} = t.buffer.active;
      if (baseY === 0) return false;

      return e.deltaY < 0 ? viewportY > 0 : viewportY < baseY;
    });

    state.current = {t, fit, written: ''};
    const observer = new ResizeObserver(() => refit(t, fit));
    observer.observe(el);

    return () => {
      observer.disconnect();
      offTheme();
      t.dispose();
      state.current = null;
    };
  }, [fill, refit]);

  // While running the output only grows, so just the new part is written; anything else starts the screen over.
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    const {t, fit} = s;

    if (text.startsWith(s.written)) {
      t.write(
        (s.written ? '' : HIDE_CURSOR) + text.slice(s.written.length),
        () => refit(t, fit),
      );
    } else {
      t.reset();
      t.write(HIDE_CURSOR + text, () => refit(t, fit));
    }

    s.written = text;
  }, [text, refit]);

  return (
    <div
      className={cn(
        'overflow-hidden rounded-(--radius-card) border border-hairline bg-code-bg',
        fill && 'flex size-full flex-col',
      )}
    >
      {/* Padding goes around the terminal's element, not on it, so the fit measures only the space for text. */}
      <div className={cn('px-3.5 py-3', fill && 'min-h-0 flex-1')}>
        <div ref={host} className={fill ? 'size-full' : undefined} />
      </div>
      {!fill && (above > 0 || onOpenTab) && (
        <div className="flex items-center gap-2 border-t border-hairline px-3.5 py-1 type-caption text-muted-soft">
          <span className="min-w-0 flex-1 truncate">{note}</span>
          {onOpenTab && (
            <button
              type="button"
              onClick={onOpenTab}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-(--radius-sm) px-1.5 py-0.5 text-muted-ink transition-colors hover:bg-surface-strong hover:text-ink"
            >
              <Maximize2Icon size={11} />
              Open in tab
            </button>
          )}
        </div>
      )}
    </div>
  );
}
