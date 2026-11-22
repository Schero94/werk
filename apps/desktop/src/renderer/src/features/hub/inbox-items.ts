import type {MemoryProposal} from '@n8n-loop/protocol';
import type {Bot} from '@n8n-loop/protocol/host-api/bots';
import type {ThreadSummary, Workspace} from '@n8n-loop/protocol/host-api/types';

import type {RunState} from './run-format';

interface InboxBase {
  /** `thread:<id>` for a thread, or `memory`. */
  id: string;
  thread: ThreadSummary | undefined;
  state: RunState;
  /** Cut off when the app closed, rather than failed on its own: shown apart from a real failure. */
  interrupted: boolean;
  unread: boolean;
  /** What the list sorts and groups it by. */
  at: number;
  title: string;
  projectId: string;
  /** The one line it shows in the list. */
  line: string;
}

/** The id of the one entry that stands for every memory suggestion. */
export const MEMORY_ITEM = 'memory';

/**
 * One entry in the Inbox: a thread that waits for the user or was cut off, a bot's conversation with something new in
 * it, or the memory suggestions waiting to be kept or dismissed, all in one entry.
 */
export type InboxItem =
  | (InboxBase & {kind: 'thread'; thread: ThreadSummary; bot?: Bot})
  | (InboxBase & {kind: 'memory'; thread: undefined; count: number});

const INTERRUPTED = 'Cut off when n8n Loop closed. Open it to continue';

/**
 * The Inbox, newest first: any thread that needs the user (an approval or a question, or a turn cut off when the app
 * closed), and any bot's conversation they haven't read since it last said something, e.g. after a routine ran while
 * they were away. An archived thread takes its entry out. Memory suggestions share one entry, dated by the newest,
 * which goes once they're all answered.
 */
export function inboxItems(
  workspace: Workspace,
  memory: readonly MemoryProposal[] = [],
  bots: readonly Bot[] = [],
): InboxItem[] {
  const botOf = new Map(bots.map(b => [b.threadId, b]));

  const threads = workspace.threads.flatMap((thread): InboxItem[] => {
    if (thread.archivedAt) return [];
    const bot = botOf.get(thread.id);
    const waiting = thread.status === 'waiting';
    const cutOff = thread.interrupted && thread.status === 'idle';
    const news = Boolean(bot && thread.unread && thread.status === 'idle');
    if (!waiting && !cutOff && !news) return [];

    return [
      {
        kind: 'thread',
        id: `thread:${thread.id}`,
        thread,
        ...(bot && {bot}),
        state: waiting ? 'waiting' : cutOff ? 'failed' : 'done',
        interrupted: cutOff && !waiting,
        unread: true,
        at: thread.updatedAt,
        title: bot?.name ?? (thread.title || 'New thread'),
        projectId: thread.projectId,
        line: waiting
          ? 'Waiting for your answer'
          : cutOff
            ? INTERRUPTED
            : 'Something new to read',
      },
    ];
  });

  const suggestions: InboxItem[] = memory.length
    ? [
        {
          kind: 'memory',
          id: MEMORY_ITEM,
          thread: undefined,
          count: memory.length,
          state: 'waiting',
          interrupted: false,
          unread: true,
          at: Math.max(...memory.map(p => p.createdAt)),
          title: 'Memory',
          projectId: '',
          line:
            memory.length === 1
              ? '1 suggestion to review'
              : `${memory.length} suggestions to review`,
        },
      ]
    : [];

  return [...threads, ...suggestions].sort((a, b) => b.at - a.at);
}

export function inboxCounts(items: readonly InboxItem[]) {
  return {
    unread: items.filter(i => i.unread).length,
    waiting: items.filter(i => i.state === 'waiting').length,
  };
}
