import {useEffect} from 'react';

import {local} from '@/lib/host';

import {findShortcut} from './find-shortcut';

/** The selected text, when it's a short single line worth searching for, as Chrome seeds its bar. */
function selectedText(): string {
  const text = window.getSelection()?.toString() ?? '';

  return text.length <= 200 && !text.includes('\n') ? text : '';
}

/**
 * Cmd+F (Ctrl+F elsewhere) opens the find bar over the window; Cmd+G and Cmd+Shift+G step through its matches.
 * `view` names what the window shows; when it changes, an open search runs again over the new content.
 * Only on the user's own machine: the find bar is a view main lays over the window.
 */
export function useFindShortcut(view: string): void {
  useEffect(() => {
    const api = local();
    if (!api) return;
    const mac = navigator.platform.startsWith('Mac');

    const onKey = (e: KeyboardEvent) => {
      const action = findShortcut(e, mac);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === 'open') void api.findOpen(null, selectedText());
      else void api.findStep(action === 'next');
    };

    // Capture phase, like Cmd+K, so a focused control doesn't swallow it first.
    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    const api = local();
    if (!api) return;
    // A moment later, so the new view has rendered (and a thread's messages arrived) before it's searched.
    const timer = setTimeout(() => void api.findRefresh(), 300);

    return () => clearTimeout(timer);
  }, [view]);
}
