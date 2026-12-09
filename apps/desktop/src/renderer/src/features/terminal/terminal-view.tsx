import {HOST_TERMINAL_PREFIX} from '@n8n-loop/protocol/host-api/capabilities';
import type {TerminalSnapshot} from '@n8n-loop/protocol/host-api/types';
import {FitAddon} from '@xterm/addon-fit';
import {WebglAddon} from '@xterm/addon-webgl';

import '@xterm/xterm/css/xterm.css';
import {Terminal} from '@xterm/xterm';
import {useEffect, useRef} from 'react';

import {host as rokura, terminals} from '@/lib/host';
import {subscribeTerminalSettings} from '@/lib/terminal-settings';
import {subscribeTheme} from '@/lib/theme';
import {cn} from '@/lib/utils';

import {terminalOptions} from './xterm-style';

/**
 * One shell's screen. The shell runs in the desktop app's main process, or on a cloud machine through the host, and
 * outlives this view: on mount it replays what the shell
 * printed so far, then follows its output. Hidden tabs stay mounted so their scrollback and selection survive.
 */
export function TerminalView({id, active}: {id: string; active: boolean}) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);

  useEffect(() => {
    const el = host.current;
    // The host's shells are on cloud machines; the rest are this computer's, which only the desktop app has.
    const api = terminals(
      id.startsWith(HOST_TERMINAL_PREFIX) ? 'cloud' : 'local',
    );

    if (!el || !api) return;
    const t = new Terminal(terminalOptions());

    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el);
    // Drawn on the GPU: the default DOM renderer lays out every changed row as elements, which a busy shell makes the
    // most expensive thing on screen. A browser allows only a few GL contexts at once, so it falls back to the DOM
    // renderer when this one's taken away or can't be made.
    let webgl: WebglAddon | null = null;

    try {
      webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl?.dispose();
        webgl = null;
      });

      t.loadAddon(webgl);
    } catch {
      webgl = null;
    }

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
    const early: {data: string; end: number}[] = [];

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
      if (
        disposed ||
        !el.clientWidth ||
        !el.clientHeight ||
        !fit.proposeDimensions()
      )
        return;
      fit.fit();
      fitted = true;
      // The first size starts the shell, so it draws its first prompt at the width it's shown at.
      void api.terminalResize(id, t.cols, t.rows).catch(() => undefined);

      flush();
    };

    const applyLook = () => {
      if (disposed) return;
      const next = terminalOptions();
      const metricsChanged =
        t.options.fontFamily !== next.fontFamily ||
        t.options.fontSize !== next.fontSize ||
        t.options.lineHeight !== next.lineHeight;

      t.options.theme = next.theme;
      t.options.fontFamily = next.fontFamily;
      t.options.fontSize = next.fontSize;
      t.options.lineHeight = next.lineHeight;
      t.options.cursorStyle = next.cursorStyle;
      t.options.cursorBlink = next.cursorBlink;
      t.options.macOptionIsMeta = next.macOptionIsMeta;
      t.options.scrollback = next.scrollback;

      if (metricsChanged) {
        webgl?.clearTextureAtlas();
        resize();
      }
    };

    const offTheme = subscribeTheme(applyLook);
    const offSettings = subscribeTerminalSettings(applyLook);

    const offData = api.onTerminalData(e => {
      if (e.id !== id) return;
      if (live) t.write(e.data);
      else early.push(e);
    });

    const offExit = api.onTerminalExit(e => {
      if (e.id === id)
        t.write(
          `\r\n\x1b[2m[Process exited with code ${e.exitCode}]\x1b[0m\r\n`,
        );
    });

    void api.terminalSnapshot(id).then(s => {
      if (disposed) return;
      snapshot = s;
      resize();
      flush();
    });

    // ⌘K (Ctrl+Shift+K elsewhere) clears the screen and scrollback, as in iTerm and Terminal. It's the terminal's own
    // action, so the shell sees nothing and keeps its prompt; Ctrl+L still goes to the shell as usual.
    t.attachCustomKeyEventHandler(e => {
      const mac =
        rokura.platform === 'darwin' ||
        (rokura.platform === 'web' &&
          /Mac|iPhone|iPad|iPod/i.test(navigator.platform));

      const clear =
        e.key.toLowerCase() === 'k' &&
        !e.altKey &&
        (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey);

      if (!clear) return true;

      if (e.type === 'keydown') {
        e.preventDefault();
        t.clear();
        void api.terminalClear(id).catch(() => undefined);
      }

      return false;
    });

    const input = t.onData(
      data => void api.terminalWrite(id, data).catch(() => undefined),
    );

    const observer = new ResizeObserver(resize);
    observer.observe(el);

    return () => {
      disposed = true;
      observer.disconnect();
      offTheme();
      offSettings();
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
    <div
      className={cn(
        'absolute inset-0 bg-code-bg pt-1 pr-3 pb-3 pl-5',
        !active && 'hidden',
      )}
    >
      <div ref={host} className="size-full overflow-hidden" />
    </div>
  );
}
