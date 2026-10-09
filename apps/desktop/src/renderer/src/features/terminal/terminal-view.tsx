import { FitAddon } from "@xterm/addon-fit";
import { type ITheme, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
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
    const resize = () => {
      // A hidden tab has no size; it fits again once it's shown.
      if (disposed || !el.clientWidth || !el.clientHeight) return;
      fit.fit();
      void window.rokura.terminalResize(id, t.cols, t.rows).catch(() => undefined);
    };

    // Output is followed before the snapshot is asked for, so nothing printed in between is lost. What arrives early
    // is held until the snapshot is in, and only what came after it is written.
    let snapshotEnd: number | null = null;
    const early: { data: string; end: number }[] = [];
    const offData = window.rokura.onTerminalData((e) => {
      if (e.id !== id) return;
      if (snapshotEnd === null) early.push(e);
      else t.write(e.data);
    });
    const offExit = window.rokura.onTerminalExit((e) => {
      if (e.id === id) t.write(`\r\n\x1b[2m[Process exited with code ${e.exitCode}]\x1b[0m\r\n`);
    });
    void window.rokura.terminalSnapshot(id).then((snapshot) => {
      if (disposed || !snapshot) return;
      t.write(snapshot.data);
      snapshotEnd = snapshot.end;
      for (const e of early) if (e.end > snapshot.end) t.write(e.data);
      early.length = 0;
      resize();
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

  return <div ref={host} className={cn("absolute inset-0 py-1.5 pl-3", !active && "hidden")} />;
}

/** The app's paper colours, with an ANSI palette that stays readable on a light background. */
function themeFrom(root: CSSStyleDeclaration): ITheme {
  const v = (name: string, fallback: string) => root.getPropertyValue(name).trim() || fallback;
  const ink = v("--color-ink", "#241c15");
  return {
    background: v("--color-surface", "#ffffff"),
    foreground: ink,
    cursor: ink,
    cursorAccent: v("--color-surface", "#ffffff"),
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
