import type {BrowserTab} from '@n8n-loop/protocol/host-api/ipc';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {local as localApi} from '@/lib/host';
import {telemetry} from '@/lib/telemetry';

export const isBrowserTabId = (id: string): boolean =>
  id.startsWith('browser:');

/** What a browser tab is called in the path and its header. */
export const browserTitle = (t: BrowserTab): string =>
  (isBlank(t.url) ? '' : t.title || hostOf(t.url)) || 'New tab';

/** A page with nothing loaded yet, which Chromium titles with its URL. */
const isBlank = (url: string) => !url || url === 'about:blank';

/** The site a browser tab shows, which tells apart tabs of the same title. */
export const hostOf = (url: string) => {
  try {
    return url ? new URL(url).host : '';
  } catch {
    return '';
  }
};

/**
 * The browser tabs open in a thread. Main keeps every thread's tabs, like artifact tabs are kept while the app runs;
 * `onReveal` runs when the agent opens a page in the current thread, with the tab to bring to the front.
 */
export function useBrowserTabs(
  threadId: string | null,
  onReveal: (id: string) => void,
  /** The user clicked, typed or scrolled in a page of the current thread themselves. */
  onTouched?: () => void,
) {
  const [all, setAll] = useState<readonly BrowserTab[]>([]);
  const reveal = useRef(onReveal);
  reveal.current = onReveal;
  const touched = useRef(onTouched);
  touched.current = onTouched;
  const thread = useRef(threadId);
  thread.current = threadId;

  useEffect(() => {
    const local = localApi();
    if (!local) return;
    let live = true;
    const off = local.onBrowserChanged(
      ({tab, closed, reveal: show, touched: byUser}) => {
        setAll(prev => {
          const rest = prev.filter(t => t.id !== tab.id);
          if (closed) return rest;
          const at = prev.findIndex(t => t.id === tab.id);

          return at < 0
            ? [...prev, tab]
            : [...rest.slice(0, at), tab, ...rest.slice(at)];
        });

        if (show && !closed && tab.threadId === thread.current)
          reveal.current(tab.id);
        if (byUser && tab.threadId === thread.current) touched.current?.();
      },
    );

    local
      .browserTabs()
      .then(tabs => live && setAll(tabs))
      .catch(() => undefined);

    return () => {
      live = false;
      off();
    };
  }, []);

  const tabs = useMemo(
    () => (threadId ? all.filter(t => t.threadId === threadId) : []),
    [all, threadId],
  );

  /** Opens an empty browser tab in the thread; resolves to its id. */
  const open = useCallback(async (): Promise<string | null> => {
    const local = localApi();
    if (!local || !threadId) return null;
    const tab = await local.browserOpen(threadId);
    telemetry.track('browser_opened', {source: 'user'});
    setAll(prev => (prev.some(t => t.id === tab.id) ? prev : [...prev, tab]));

    return tab.id;
  }, [threadId]);

  const close = useCallback((id: string) => {
    setAll(prev => prev.filter(t => t.id !== id));
    void localApi()
      ?.browserClose(id)
      .catch((err: unknown) => console.error(err));
  }, []);

  return {tabs, open, close};
}
