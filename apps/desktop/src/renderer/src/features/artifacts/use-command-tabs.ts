import {useCallback, useMemo} from 'react';

import {isTabOf, useKeptByKey} from '@/lib/kept-tabs';

/**
 * A run_command call's output opened full size in its own tab. Like a file tab it isn't part of the transcript: the
 * tab names the call, and shows its output from the transcript, live while it runs.
 */
export interface CommandTab {
  kind: 'command';
  id: string;
  /** The run_command call whose output it shows. */
  callId: string;
  /** The command's first line. */
  title: string;
}

const PREFIX = 'command:';
const commandTabId = (callId: string): string => PREFIX + callId;
export const isCommandTabId = (id: string): boolean => id.startsWith(PREFIX);

const isCommandTab = (v: unknown): v is CommandTab =>
  isTabOf('command')(v) && typeof (v as CommandTab).callId === 'string';

/** The command tabs open in each thread, kept across restarts, like file tabs. */
export function useCommandTabs(threadId: string | null) {
  const [byThread, setByThread] = useKeptByKey(
    'rokura.commandTabs',
    isCommandTab,
  );

  const update = useCallback(
    (fn: (tabs: CommandTab[]) => CommandTab[]) => {
      if (!threadId) return;
      setByThread(prev =>
        new Map(prev).set(threadId, fn(prev.get(threadId) ?? [])),
      );
    },
    [threadId, setByThread],
  );

  const tabs = useMemo(
    () => (threadId ? (byThread.get(threadId) ?? []) : []),
    [byThread, threadId],
  );

  /** Opens a call's tab, or finds its open one; returns the tab's id. */
  const open = useCallback(
    (callId: string, command: string): string => {
      const id = commandTabId(callId);
      const title = (command.split('\n')[0] ?? '').trim() || 'Command';
      update(list =>
        list.some(t => t.id === id)
          ? list
          : [...list, {kind: 'command', id, callId, title}],
      );

      return id;
    },
    [update],
  );

  const close = useCallback(
    (id: string) => update(list => list.filter(t => t.id !== id)),
    [update],
  );

  return {tabs, open, close};
}
