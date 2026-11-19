import type {LocalApi} from '@n8n-loop/protocol/host-api/ipc';
import {useEffect, useState} from 'react';

import {isQuickOpenShortcut} from '@/features/command-palette/quick-open-logic';
import {useLatest} from '@/lib/hooks';

import {type PanelShortcut, panelShortcut} from './panel-shortcut';

interface Options {
  local: LocalApi | undefined;
  /** Whether a project's files are at hand for quick open; it closes when they aren't. */
  canQuickOpen: boolean;
  /** Ctrl+`: between the conversation and a terminal. */
  onToggleTerminal(): void;
  /** Cmd+W: leaves what sits over the thread, or closes the window. */
  onCloseKey(): void;
  /** The right panel's keys (panel-shortcut.ts); false when there's no panel to act on, so the key goes on. */
  onPanelKey(action: PanelShortcut): boolean;
}

const isMac = () => navigator.platform.startsWith('Mac');

/** Listens on the window in the capture phase, so a focused terminal doesn't take the key first. */
function useCaptureKey(onKey: (e: KeyboardEvent) => void, enabled = true) {
  const latest = useLatest(onKey);

  useEffect(() => {
    if (!enabled) return;
    const listener = (e: KeyboardEvent) => latest.current(e);
    window.addEventListener('keydown', listener, true);

    return () => window.removeEventListener('keydown', listener, true);
  }, [enabled, latest]);
}

/** The app's window-wide keys, and the palette and quick open they toggle. */
export function useAppShortcuts({
  local,
  canQuickOpen,
  onToggleTerminal,
  onCloseKey,
  onPanelKey,
}: Options) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const closeKey = useLatest(onCloseKey);

  // Ctrl+` flips between the conversation and a terminal, as in most editors. The shell never sees it.
  useCaptureKey(e => {
    if (!e.ctrlKey || e.metaKey || e.altKey || e.code !== 'Backquote') return;
    e.preventDefault();
    e.stopPropagation();
    onToggleTerminal();
  });

  // Cmd+W leaves what sits over the thread (an artifact, a tab, code review) before it closes the window. Main sends
  // the key, since a focused frame or browser tab keeps it from this page.
  useEffect(
    () => local?.onCloseKey(() => closeKey.current()),
    [local, closeKey],
  );

  // Cmd+K (Ctrl+K elsewhere) opens the command palette.
  useCaptureKey(e => {
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    if (!mod || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
    e.preventDefault();
    e.stopPropagation();
    setPaletteOpen(open => !open);
  });

  // The right panel's keys. Capture phase, like Cmd+K, so a focused control doesn't take them.
  useCaptureKey(e => {
    const action = panelShortcut(e, isMac());
    if (!action || !onPanelKey(action)) return;
    e.preventDefault();
    e.stopPropagation();
  });

  // Cmd+P (Ctrl+P elsewhere) opens a file by name, only where the project's files are.
  useEffect(() => {
    if (!canQuickOpen) setQuickOpen(false);
  }, [canQuickOpen]);

  useCaptureKey(e => {
    if (!isQuickOpenShortcut(e, isMac())) return;
    // A terminal's Ctrl+P is the shell's.
    if ((e.target as Element | null)?.closest?.('.xterm')) return;
    e.preventDefault();
    e.stopPropagation();
    setPaletteOpen(false);
    setQuickOpen(open => !open);
  }, canQuickOpen);

  return {paletteOpen, setPaletteOpen, quickOpen, setQuickOpen};
}
