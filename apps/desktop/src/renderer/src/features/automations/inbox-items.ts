import type {
  Automation,
  AutomationsView,
  AutomationRun,
} from '@n8n-loop/protocol/host-api/automations';
import type {ThreadSummary, Workspace} from '@n8n-loop/protocol/host-api/types';

import {type RunState, runState} from './parts';

/** One result in the Inbox: a run, its automation, and its thread when it started one. */
export interface InboxItem {
  run: AutomationRun;
  automation: Automation;
  thread: ThreadSummary | undefined;
  state: RunState;
  unread: boolean;
}

/**
 * The Inbox, newest first: runs that finished or are waiting for the user. Running and skipped runs aren't results
 * yet; an archived thread takes its run out; runs of deleted automations go with them.
 */
export function inboxItems(
  view: AutomationsView | null,
  workspace: Workspace,
): InboxItem[] {
  if (!view) return [];
  const automations = new Map(view.automations.map(a => [a.id, a]));
  const threads = new Map(workspace.threads.map(t => [t.id, t]));

  return view.runs.flatMap(run => {
    const automation = automations.get(run.automationId);
    if (!automation) return [];
    const thread = run.threadId ? threads.get(run.threadId) : undefined;
    // A thread that's gone (deleted) or archived is out of the Inbox.
    if (run.threadId && (!thread || thread.archivedAt)) return [];
    const state = runState(run, thread);
    if (state === 'running' || state === 'skipped') return [];

    return [
      {
        run,
        automation,
        thread,
        state,
        unread: state === 'waiting' || Boolean(thread?.unread),
      },
    ];
  });
}

export function inboxCounts(items: readonly InboxItem[]) {
  return {
    unread: items.filter(i => i.unread).length,
    waiting: items.filter(i => i.state === 'waiting').length,
  };
}
