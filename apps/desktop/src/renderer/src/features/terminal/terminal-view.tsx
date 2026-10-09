import { FitAddon } from "@xterm/addon-fit";
import { type ITheme, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { TerminalSnapshot } from "@shared/types";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * One shell's screen. The shell runs in the main process and outlives this view: on mount it replays what the shell
 * printed so far, then follows its output. Hidden tabs stay mounted so their scrollback and selection survive.
 */
export function TerminalView({ id, active }: { id: string; active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = getComputedStyle(document.documentElement);
    const t = new Terminal({
      fontFamily: root.getPropertyValue("--font-mono").trim() || "monospace",
      fontSize: 12.5,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 10_000,
      macOptionIsMeta: true,
      theme: themeFrom(root),
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el);
    term.current = t;

    let disposed = false;

    // Nothing is written until the screen has its real size: output is laid out for the width the shell was told,
    // and replaying it at xterm's default 80 columns wraps it differently. zsh's missing-newline mark (an inverted
    // `%` padded with spaces to the full width) would then wrap onto a line of its own.
    //
    // Output is followed before the snapshot is asked for, so nothing printed in between is lost. What arrives early
    // is held until both the snapshot and the size are in, and only what came after the snapshot is written.
    let snapshot: TerminalSnapshot | null | undefined;
    let fitted = false;
    let live = false;
    const early: { data: string; end: number }[] = [];
    const flush = () => {
      if (live || !fitted || snapshot === undefined) return;
      live = true;
      if (snapshot) {
        t.write(snapshot.data);
        for (const e of early) if (e.end > snapshot.end) t.write(e.data);
      }
      early.length = 0;
    };

    const resize = () => {
      // A hidden tab has no size, and a screen not yet laid out can't measure its characters; it fits once it can.
      if (disposed || !el.clientWidth || !el.clientHeight || !fit.proposeDimensions()) return;
      fit.fit();
      fitted = true;
      // The first size starts the shell, so it draws its first prompt at the width it's shown at.
      void window.rokura.terminalResize(id, t.cols, t.rows).catch(() => undefined);
      flush();
    };

    const offData = window.rokura.onTerminalData((e) => {
      if (e.id !== id) return;
      if (live) t.write(e.data);
      else early.push(e);
    });
    const offExit = window.rokura.onTerminalExit((e) => {
      if (e.id === id) t.write(`\r\n\x1b[2m[Process exited with code ${e.exitCode}]\x1b[0m\r\n`);
    });
    void window.rokura.terminalSnapshot(id).then((s) => {
      if (disposed) return;
      snapshot = s;
      resize();
      flush();
    });

    // ⌘K (Ctrl+Shift+K elsewhere) clears the screen and scrollback, as in iTerm and Terminal. It's the terminal's own
    // action, so the shell sees nothing and keeps its prompt; Ctrl+L still goes to the shell as usual.
    t.attachCustomKeyEventHandler((e) => {
      const mac = window.rokura.platform === "darwin";
      const clear =
        e.key.toLowerCase() === "k" && !e.altKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey);
      if (!clear) return true;
      if (e.type === "keydown") {
        e.preventDefault();
        t.clear();
        void window.rokura.terminalClear(id).catch(() => undefined);
      }
      return false;
    });

    const input = t.onData((data) => void window.rokura.terminalWrite(id, data).catch(() => undefined));
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => {
      disposed = true;
      observer.disconnect();
      offData();
      offExit();
      input.dispose();
      t.dispose();
      term.current = null;
    };
  }, [id]);

  useEffect(() => {
    if (active) term.current?.focus();
  }, [active]);

  // The padding lines the text up with the title bar's breadcrumb. It sits on an outer box: the fit addon sizes the
  // terminal to its parent's full box, padding included, so padding on the host would make it overflow, bring up the
  // window's scrollbar, refit, and flicker.
  return (
    <div className={cn("absolute inset-0 pt-1 pr-3 pb-3 pl-5", !active && "hidden")}>
      <div ref={host} className="size-full overflow-hidden" />
    </div>
  );
}

/**
 * The app's ink on the main column's own colour, so the terminal reads as part of the page. Opaque on purpose: xterm's
 * stylesheet paints black behind a transparent theme. The ANSI palette stays readable on the light background.
 */
function themeFrom(root: CSSStyleDeclaration): ITheme {
  const v = (name: string, fallback: string) => root.getPropertyValue(name).trim() || fallback;
  const ink = v("--color-ink", "#241c15");
  return {
    background: v("--color-surface-soft", "#f6f5f2"),
    foreground: ink,
    cursor: ink,
    cursorAccent: v("--color-surface-soft", "#f6f5f2"),
    selectionBackground: v("--color-selection", "#c9dcf5"),
    black: "#2e3436",
    red: "#c01c28",
    green: "#26883a",
    yellow: "#a36b00",
    blue: "#1a5fb4",
    magenta: "#8f3fa8",
    cyan: "#0e7c86",
    white: "#8a8a85",
    brightBlack: "#5e5c64",
    brightRed: "#e01b24",
    brightGreen: "#2ea043",
    brightYellow: "#b88600",
    brightBlue: "#2a7bde",
    brightMagenta: "#a347ba",
    brightCyan: "#1597a3",
    brightWhite: "#3d3d3a",
  };
}
