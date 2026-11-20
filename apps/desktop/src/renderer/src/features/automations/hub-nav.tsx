import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {CalendarClockIcon, InboxIcon} from 'lucide-react';

import {SidebarMeta, SidebarNav, ThreadStatusMark} from '@/features/sidebar';

/** The Inbox and Automations rows above Projects in the sidebar. */
export function HubNav({
  page,
  unread,
  waiting,
  onInbox,
  onAutomations,
}: {
  /** Which of the two is open, if either. */
  page: 'inbox' | 'automations' | null;
  unread: number;
  waiting: number;
  onInbox: () => void;
  onAutomations: () => void;
}) {
  return (
    <div className="mt-3 flex flex-col gap-0.5">
      <SidebarNav
        active={page === 'inbox'}
        onClick={onInbox}
        aria-current={page === 'inbox' ? 'page' : undefined}
      >
        <InboxIcon size={14} />
        <span className="flex-1">Inbox</span>
        {/* The thread rows' marks: the attention dot when a run waits for you, else the unread dot. */}
        {(waiting > 0 || unread > 0) && (
          <span
            className="flex items-center gap-2"
            title={`${unread} unread${waiting ? `, ${waiting} waiting for you` : ''}`}
          >
            {unread > 0 && <SidebarMeta>{unread}</SidebarMeta>}
            <span className="flex w-4 justify-center">
              <ThreadStatusMark
                thread={
                  (waiting > 0
                    ? {status: 'waiting'}
                    : {status: 'idle', unread: true}) as ThreadSummary
                }
              />
            </span>
          </span>
        )}
      </SidebarNav>
      <SidebarNav
        active={page === 'automations'}
        onClick={onAutomations}
        aria-current={page === 'automations' ? 'page' : undefined}
      >
        <CalendarClockIcon size={14} />
        <span className="flex-1">Automations</span>
      </SidebarNav>
    </div>
  );
}
