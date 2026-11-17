import type {QueuedMessage} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowUpIcon,
  ClockIcon,
  CornerDownRightIcon,
  LoaderIcon,
  PaperclipIcon,
  XIcon,
} from 'lucide-react';

import {
  ComposerTab,
  TAB_ICON_ACTION_LAST,
  TabIconAction,
} from '@/components/composer-tab';
import {cn} from '@/lib/utils';

export type QueueAction = 'send' | 'steer' | 'unsteer' | 'remove';

/**
 * A strip above the composer listing messages sent while the agent was working, one row each, like the changes bar.
 * Each waits for the running turn to finish, or can steer it or go out now.
 */
export function QueueBar({
  queued,
  running,
  held = false,
  onAction,
}: {
  queued: QueuedMessage[];
  /** The agent is working, so a message can steer it. */
  running: boolean;
  /** A git change waits to run in the thread's place: messages go out after it, and can't be sent ahead of it. */
  held?: boolean;
  onAction: (id: string, action: QueueAction) => void;
}) {
  if (queued.length === 0) return null;

  return (
    <ComposerTab>
      {queued.map((m, i) => (
        <div
          key={m.id}
          className={cn(
            'flex items-center gap-1.5 py-1 pr-2 pl-4',
            i > 0 && 'border-t border-hairline',
          )}
        >
          {m.steering || m.interrupting ? (
            <LoaderIcon
              size={12}
              className="shrink-0 animate-spin text-muted-ink"
            />
          ) : (
            <ClockIcon size={12} className="shrink-0 text-muted-ink" />
          )}
          <span className="min-w-0 flex-1 truncate py-1" title={m.text}>
            {m.text || <span className="text-muted-ink">Attachments only</span>}
            {held && !m.steering && !m.interrupting && (
              <span className="text-muted-ink">
                {' '}
                · sends after the git change
              </span>
            )}
          </span>
          {m.attachments.length > 0 && (
            <span
              className="inline-flex shrink-0 items-center gap-0.5 text-muted-ink"
              title={m.attachments.map(a => a.name).join(', ')}
            >
              <PaperclipIcon size={11} />
              {m.attachments.length}
            </span>
          )}
          {(m.steering || m.interrupting) && (
            <span className="shrink-0 px-1 text-muted-ink">
              {m.interrupting ? 'Sending…' : 'Steering…'}
            </span>
          )}
          {!m.interrupting && (
            <>
              {running && !m.steering && (
                <TabIconAction
                  label="Steer: the agent reads it after its current step, without stopping"
                  onClick={() => onAction(m.id, 'steer')}
                >
                  <CornerDownRightIcon size={13} />
                </TabIconAction>
              )}
              {/* The main action: the same shape as the others, picked out by its brighter icon. */}
              {!held && (
                <TabIconAction
                  label={
                    running
                      ? 'Send now: stop the agent and send this instead'
                      : 'Send now'
                  }
                  className="text-ink"
                  onClick={() => onAction(m.id, 'send')}
                >
                  <ArrowUpIcon size={13} />
                </TabIconAction>
              )}
              <TabIconAction
                label={
                  m.steering
                    ? 'Stop steering: it waits for the turn to finish'
                    : 'Remove from the queue'
                }
                className={TAB_ICON_ACTION_LAST}
                onClick={() =>
                  onAction(m.id, m.steering ? 'unsteer' : 'remove')
                }
              >
                <XIcon size={13} />
              </TabIconAction>
            </>
          )}
        </div>
      ))}
    </ComposerTab>
  );
}
