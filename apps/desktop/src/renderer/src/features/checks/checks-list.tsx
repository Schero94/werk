import type {CheckRun} from '@n8n-loop/protocol/host-api/checks';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import {
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
} from 'lucide-react';
import {useState} from 'react';

import {isBoolean, useStoredState} from '@/app/use-stored-state';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {checksSummary} from './checks-pure';

const ICON: Record<
  CheckRun['bucket'],
  {Icon: typeof CircleCheckIcon; cls: string}
> = {
  pass: {Icon: CircleCheckIcon, cls: 'text-success-ink'},
  fail: {Icon: CircleXIcon, cls: 'text-error-ink'},
  pending: {Icon: LoaderCircleIcon, cls: 'animate-spin text-warning-ink'},
  skipping: {Icon: CircleDashedIcon, cls: 'text-muted-ink'},
  cancel: {Icon: CircleDashedIcon, cls: 'text-muted-ink'},
};

/** How long a check ran, or how long it's been running. */
function checkTime(check: CheckRun): string | null {
  if (!check.startedAt) return null;
  const started = new Date(check.startedAt).getTime();
  const end = check.completedAt
    ? new Date(check.completedAt).getTime()
    : Date.now();

  const seconds = Math.max(0, Math.round((end - started) / 1000));
  if (seconds < 60) return `${seconds}s`;

  return `${Math.round(seconds / 60)}m`;
}

/** A failed check's row, expandable to the tail of its job log. */
function CheckLog({place, check}: {place: Place; check: CheckRun}) {
  const [log, setLog] = useState<string | null | 'loading'>(null);

  const toggle = () => {
    if (log !== null) {
      setLog(null);

      return;
    }

    if (!check.link) return;
    setLog('loading');
    void host
      .getCheckLog(place, check.link)
      .then(text => setLog(text))
      .catch(() => setLog(null));
  };

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        className="flex items-center gap-1 px-1 py-0.5 type-caption text-muted-ink hover:text-ink"
      >
        <ChevronRightIcon
          size={12}
          className={cn('transition-transform', log !== null && 'rotate-90')}
        />
        Log
      </button>
      {log === 'loading' && (
        <p className="px-1 py-1 type-caption text-muted-ink">Loading…</p>
      )}
      {log && log !== 'loading' && (
        <pre className="max-h-48 overflow-auto rounded-xs bg-surface px-2 py-1.5 type-caption text-ink">
          {log}
        </pre>
      )}
    </div>
  );
}

/** The pull request's CI checks: status icon, name, how long it ran, a link out, and a failed check's log. */
export function ChecksList({
  place,
  checks,
}: {
  place: Place;
  checks: CheckRun[];
}) {
  const [collapsed, setCollapsed] = useStoredState(
    'rokura.checks.collapsed',
    false,
    isBoolean,
  );

  if (checks.length === 0)
    return (
      <p className="px-4 py-2 type-small text-muted-ink">No checks reported.</p>
    );

  const summary = checksSummary(checks);

  return (
    <div className="flex flex-col">
      {summary && (
        <button
          type="button"
          onClick={() => setCollapsed(c => !c)}
          className="flex items-center gap-1.5 px-4 py-2 type-small text-ink hover:bg-floor-hover"
        >
          <ChevronRightIcon
            size={12}
            className={cn(
              'shrink-0 transition-transform',
              !collapsed && 'rotate-90',
            )}
          />
          {summary}
        </button>
      )}
      {!collapsed && (
        <ul className="flex flex-col gap-0.5 px-2 py-1">
          {checks.map((check, i) => {
            const {Icon, cls} = ICON[check.bucket];
            const time = checkTime(check);
            const link = check.link;

            return (
              <li
                key={`${check.name}-${i}`}
                className="rounded-xs px-2 py-1.5 hover:bg-floor-hover"
              >
                <div className="flex items-center gap-2">
                  <Icon size={14} className={cn('shrink-0', cls)} />
                  <span className="min-w-0 flex-1 truncate type-small text-ink">
                    {check.workflow
                      ? `${check.workflow} / ${check.name}`
                      : check.name}
                  </span>
                  {time && (
                    <span className="shrink-0 type-caption text-muted-ink">
                      {time}
                    </span>
                  )}
                  {link && (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            onClick={() => window.open(link, '_blank')}
                            aria-label="Open on GitHub"
                            className="shrink-0 cursor-pointer text-muted-ink hover:text-ink"
                          />
                        }
                      >
                        <ExternalLinkIcon size={13} />
                      </TooltipTrigger>
                      <TooltipContent>Open on GitHub</TooltipContent>
                    </Tooltip>
                  )}
                </div>
                {check.bucket === 'fail' && check.link && (
                  <CheckLog place={place} check={check} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
