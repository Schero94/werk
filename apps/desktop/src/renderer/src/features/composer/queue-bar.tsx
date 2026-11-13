import type {QueuedMessage} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowUpIcon,
  ClockIcon,
  CornerDownRightIcon,
  LoaderIcon,
  PaperclipIcon,
  XIcon,
} from 'lucide-react';

import {TAB_ACTION as ACTION, ComposerTab} from '@/components/composer-tab';
import {cn} from '@/lib/utils';

export type QueueAction = 'send' | 'steer' | 'remove';

/**
 * A strip above the composer listing messages sent while the agent was working, one row each, like the changes bar.
 * Each waits for the running turn to finish, or can steer it or go out now.
 */
export function QueueBar({
  queued,
  running,
  onAction,
}: {
  queued: QueuedMessage[];
  /** The agent is working, so a message can steer it. */
  running: boolean;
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
          {m.steering || m.interrupting ? (
            <span className="shrink-0 px-2 text-muted-ink">
              {m.interrupting ? 'Sending…' : 'Steering…'}
            </span>
          ) : (
            <>
              {running && (
                <button
                  type="button"
                  className={ACTION}
                  title="Give the agent this message now, without stopping it; it reads it after its current step"
                  onClick={() => onAction(m.id, 'steer')}
                >
                  <CornerDownRightIcon size={12} />
                  Steer
                </button>
              )}
              <button
                type="button"
                className={ACTION}
                title={
                  running
                    ? 'Stop the agent and send this message instead'
                    : 'Send this message'
                }
                onClick={() => onAction(m.id, 'send')}
              >
                <ArrowUpIcon size={12} />
                Send now
              </button>
              <button
                type="button"
                className={cn(ACTION, 'px-1')}
                title="Remove from the queue"
                aria-label="Remove from the queue"
                onClick={() => onAction(m.id, 'remove')}
              >
                <XIcon size={12} />
              </button>
            </>
          )}
        </div>
      ))}
    </ComposerTab>
  );
}
