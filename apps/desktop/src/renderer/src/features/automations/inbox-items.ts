import type {MemoryProposal} from '@n8n-loop/protocol';
import type {
  Automation,
  AutomationsView,
  AutomationRun,
} from '@n8n-loop/protocol/host-api/automations';
import type {ThreadSummary, Workspace} from '@n8n-loop/protocol/host-api/types';

import {type RunState, runLine, runState} from './run-format';

interface InboxBase {
  /** The run's id, `thread:<id>` for a thread of the user's own, or `memory`. */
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
 * One entry in the Inbox: an automation's run with its thread when it started one, a thread of the user's own that
 * waits for them or was cut off, or the memory suggestions waiting to be kept or dismissed, all in one entry.
 */
export type InboxItem =
  | (InboxBase & {kind: 'run'; run: AutomationRun; automation: Automation})
  | (InboxBase & {kind: 'thread'; thread: ThreadSummary})
  | (InboxBase & {kind: 'memory'; thread: undefined; count: number});

const INTERRUPTED = 'Cut off when n8n Loop closed. Open it to continue';

/**
 * The Inbox, newest first: runs that finished or are waiting for the user, and any other thread that needs them (an
 * approval or a question, or a turn cut off when the app closed). Running and skipped runs aren't results yet; an
 * archived thread takes its entry out; runs of deleted automations go with them. Memory suggestions share one entry,
 * dated by the newest, which goes once they're all answered.
 */
export function inboxItems(
  view: AutomationsView | null,
  workspace: Workspace,
  memory: readonly MemoryProposal[] = [],
): InboxItem[] {
  const automations = new Map(view?.automations.map(a => [a.id, a]));
  const threads = new Map(workspace.threads.map(t => [t.id, t]));
  const covered = new Set<string>();

  const runs = (view?.runs ?? []).flatMap((run): InboxItem[] => {
    const automation = automations.get(run.automationId);
    if (!automation) return [];
    const thread = run.threadId ? threads.get(run.threadId) : undefined;
    if (run.threadId) covered.add(run.threadId);
    // A thread that's gone (deleted) or archived is out of the Inbox.
    if (run.threadId && (!thread || thread.archivedAt)) return [];
    const state = runState(run, thread);
    if (state === 'running' || state === 'skipped') return [];

    return [
      {
        kind: 'run',
        id: run.id,
        run,
        automation,
        thread,
        state,
        interrupted: state === 'failed' && run.outcome === 'interrupted',
        unread: state === 'waiting' || Boolean(thread?.unread),
        at: run.startedAt,
        title: automation.name,
        projectId: automation.projectId,
        line: runLine(run, state),
      },
    ];
  });

  const own = workspace.threads.flatMap((thread): InboxItem[] => {
    if (covered.has(thread.id) || thread.archivedAt) return [];
    const waiting = thread.status === 'waiting';
    if (!waiting && !(thread.interrupted && thread.status === 'idle'))
      return [];

    return [
      {
        kind: 'thread',
        id: `thread:${thread.id}`,
        thread,
        state: waiting ? 'waiting' : 'failed',
        interrupted: !waiting,
        unread: true,
        at: thread.updatedAt,
        title: thread.title || 'New thread',
        projectId: thread.projectId,
        line: waiting ? 'Waiting for your answer' : INTERRUPTED,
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

  return [...runs, ...own, ...suggestions].sort((a, b) => b.at - a.at);
}

export function inboxCounts(items: readonly InboxItem[]) {
  return {
    unread: items.filter(i => i.unread).length,
    waiting: items.filter(i => i.state === 'waiting').length,
  };
}
