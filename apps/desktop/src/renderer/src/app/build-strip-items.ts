import {type Artifacts, versionAt} from '@/features/artifacts';
import {browserTitle, hostOf} from '@/features/browser/browser-tabs';
import type {StripItem} from '@/features/tabs';

import type {useThreadTabs} from './use-thread-tabs';

type ThreadTabsState = ReturnType<typeof useThreadTabs>;

export interface BuildStripItemsOptions {
  tabs: ThreadTabsState;
  artifacts: Artifacts;
  threadId: string | null;
  cloudThread: boolean;
  localFiles: boolean;
  unsavedPaths: ReadonlySet<string>;
  createdPaths: ReadonlySet<string>;
}

/**
 * Builds the ordered list of tab-strip items open alongside a thread's conversation: artifacts, project files,
 * commands, browser tabs, and terminals, in the order they were opened.
 */
export function buildStripItems({
  tabs,
  artifacts,
  threadId,
  cloudThread,
  localFiles,
  unsavedPaths,
  createdPaths,
}: BuildStripItemsOptions): StripItem[] {
  const stripItems = new Map<string, StripItem>();

  for (const t of tabs.artifactTabs.tabs) {
    const a = artifacts.byGroup.get(t.group);
    if (!a) continue;
    const v = versionAt(a, t.n);
    const page =
      v.kind === 'page' && threadId && !cloudThread
        ? v.pages[Math.min(t.page, v.pages.length - 1)]
        : undefined;

    stripItems.set(t.id, {
      id: t.id,
      title: v.title,
      kind: v.kind,
      ...(page &&
        threadId && {
          menu: {
            kind: 'page',
            threadId,
            callId: v.callId,
            file: page.file,
          },
        }),
    });
  }

  for (const t of tabs.fileTabs.tabs) {
    const slash = t.path.lastIndexOf('/');
    stripItems.set(t.id, {
      id: t.id,
      title: t.title,
      kind: t.pick ? 'explorer' : 'file',
      ...(slash > 0 && {hint: t.path.slice(0, slash)}),
      ...(!t.pick && unsavedPaths.has(t.path) && {unsaved: true}),
      ...(!t.pick &&
        localFiles && {
          menu: {
            kind: 'file',
            path: t.path,
            ...(createdPaths.has(t.path) && {unsavedNew: true}),
          },
        }),
    });
  }

  for (const t of tabs.commandTabs.tabs)
    stripItems.set(t.id, {id: t.id, title: t.title, kind: 'command'});

  for (const t of tabs.browserTabs.tabs)
    stripItems.set(t.id, {
      id: t.id,
      title: browserTitle(t),
      kind: 'browser',
      hint: hostOf(t.url) || undefined,
    });

  for (const t of tabs.toolTabs)
    stripItems.set(t.id, {id: t.id, title: t.title, kind: 'terminal'});

  return tabs.order.flatMap(id => {
    const item = stripItems.get(id);

    return item ? [item] : [];
  });
}
