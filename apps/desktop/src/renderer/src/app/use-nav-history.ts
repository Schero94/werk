import {useEffect, useRef, useState} from 'react';

import type {HubView} from '@/features/automations';
import type {FactoryLocation} from '@/features/factory';
import {host} from '@/lib/host';

import type {ProjectEditor} from './use-project-editor';

const LIMIT = 100;

/**
 * Where the user is in the app, as one snapshot: the thread, the tab in front of it, and whichever page covers it
 * (settings and its tab, memory and its view, usage, a project page, code review, context). Back and forward step
 * between these like a browser, so every way of moving around the app is undoable the same way.
 */
export interface NavLocation {
  thread: string | null;
  tab: string | null;
  settings: boolean;
  railPage: 'settings' | 'memory' | 'factory';
  settingsTab: string;
  settingsProvider: string | null;
  memoryView: string;
  /** Factory's project and page. */
  factory: FactoryLocation;
  usage: boolean;
  /** The Inbox or an Automations page, or null. */
  hub: HubView | null;
  editor: ProjectEditor | undefined;
  changes: boolean;
  context: boolean;
}

/**
 * Only the parts that are on screen count, so changing a hidden setting (e.g. the remembered settings tab while in a
 * thread) adds no entry. The Inbox and Automations pages hide the thread entirely, so it isn't part of where they are:
 * opening one of their runs and going back lands on the page whatever thread was under it.
 */
function visible(l: NavLocation): string {
  if (isHubPage(l)) return JSON.stringify({hub: l.hub});

  const page = l.editor
    ? {editor: l.editor}
    : l.settings
      ? l.railPage === 'memory'
        ? {memory: l.memoryView}
        : l.railPage === 'factory'
          ? {factory: l.factory}
          : {settings: l.settingsTab, provider: l.settingsProvider}
      : l.usage
        ? {usage: true}
        : l.hub
          ? {hub: l.hub}
          : {tab: l.tab, changes: l.changes, context: l.context};

  return JSON.stringify({thread: l.thread, ...page});
}

/** Whether the Inbox or an Automations page is what's on screen, rather than a page over it. */
export function isHubPage(l: NavLocation): boolean {
  return Boolean(l.hub) && !l.editor && !l.settings && !l.usage;
}

/**
 * Browser-style back and forward over `NavLocation`s. Every change of the visible location adds an entry; stepping
 * back or forward calls `restore` and adds nothing. Moving to another thread opens it first, then restores the rest
 * once it's shown, since opening a thread resets the page. Entries `exists` rejects (a deleted thread, a closed tab) are
 * skipped.
 */
export function useNavHistory(
  location: NavLocation,
  exists: (l: NavLocation) => boolean,
  restore: (l: NavLocation) => void,
) {
  const [{stack, index}, setState] = useState<{
    stack: NavLocation[];
    index: number;
  }>({stack: [], index: -1});

  const pending = useRef<NavLocation | null>(null);
  const key = visible(location);

  useEffect(() => {
    const want = pending.current;

    if (want) {
      // Still waiting for the thread to open.
      if (want.thread !== location.thread) return;
      pending.current = null;

      if (visible(want) !== key) {
        restore(want);

        return;
      }
    }

    setState(s => {
      if (s.stack[s.index] && visible(s.stack[s.index]!) === key) return s;
      const next = [...s.stack.slice(0, s.index + 1), location].slice(-LIMIT);

      return {stack: next, index: next.length - 1};
    });
    // `key` is the location as far as history cares; restore is a fresh closure each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const onCurrent =
    stack[index] !== undefined && visible(stack[index]!) === key;

  const find = (from: number, step: 1 | -1) => {
    for (let i = from; i >= 0 && i < stack.length; i += step)
      if (visible(stack[i]!) !== key && exists(stack[i]!)) return i;

    return -1;
  };

  const backIndex = find(onCurrent ? index - 1 : index, -1);
  const forwardIndex = find(index + 1, 1);

  const go = (i: number) => {
    if (i < 0) return;
    const entry = stack[i]!;
    setState(s => ({...s, index: i}));

    // A hub page covers whatever thread is open, so it comes back over the current one.
    if (entry.thread && entry.thread !== location.thread && !isHubPage(entry)) {
      pending.current = entry;
      void host.openThread(entry.thread);

      return;
    }

    restore(entry);
  };

  return {
    canGoBack: backIndex >= 0,
    canGoForward: forwardIndex >= 0,
    back: () => go(backIndex),
    forward: () => go(forwardIndex),
  };
}
