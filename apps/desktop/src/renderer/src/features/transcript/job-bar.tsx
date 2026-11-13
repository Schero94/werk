import {shortCommand} from '@n8n-loop/protocol';
import {useEffect, useMemo, useState} from 'react';

import {useArtifacts} from '@/features/artifacts/context';

import {jobIndex, showJobRow} from './job-refs';
import {clock, stopJob} from './tool-row';
import type {Item} from './transcript-reducer';

interface RunningJob {
  id: string;
  callId: string;
  command: string;
  startedAt: number;
  waiting: boolean;
  /** The last line it printed. */
  latest: string;
}

// Colour and cursor codes, so the bar shows the line's text.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** The last line with text in it; only the tail is read, since a long build's output reruns this on every line. */
function lastLine(output: string): string {
  const lines = output
    .slice(-4000)
    .replace(ANSI, '')
    .split(/\r?\n|\r/);

  return lines.findLast(line => line.trim())?.trim() ?? '';
}

/** The background commands still running in a thread, oldest first. */
export function runningJobs(items: readonly Item[]): RunningJob[] {
  const out: RunningJob[] = [];

  for (const item of items) {
    if (item.kind !== 'tool' || item.job?.state !== 'running') continue;
    const {command} = (item.input ?? {}) as {command?: unknown};
    out.push({
      id: item.job.id,
      callId: item.id,
      command: typeof command === 'string' ? command : item.job.id,
      startedAt: item.job.startedAt,
      waiting: item.job.waiting,
      latest: lastLine(item.job.output),
    });
  }

  return out;
}

/**
 * The thread's background commands, pinned above the message box while they run, so a dev server or a release
 * scrolled far up the transcript stays in sight: each shows its latest line, how long it has run, Show (its row in
 * the transcript) and Stop.
 */
export function JobBar({
  items,
}: {
  items: readonly Item[];
}): React.JSX.Element | null {
  const jobs = useMemo(() => runningJobs(items), [items]);
  const index = useMemo(() => jobIndex(items), [items]);
  const {openCommand} = useArtifacts();
  const [now, setNow] = useState(() => Date.now());
  const live = jobs.length > 0;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, [live]);

  if (!live) return null;

  return (
    <div className="pointer-events-auto flex w-full min-w-0 animate-in flex-col overflow-hidden rounded-[12px] bg-surface shadow-(--shadow-md) ring-1 ring-hairline-soft duration-200 fade-in-0">
      {jobs.map(job => {
        const ref = index.byId.get(job.id);

        return (
          <div
            key={job.id}
            className="flex min-w-0 items-center gap-2.5 border-hairline-soft py-1 pr-1 pl-3 type-small not-last:border-b"
          >
            <span className="relative inline-flex size-2 shrink-0">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-success" />
            </span>
            <span
              className="shrink-0 font-mono text-[12px] font-medium text-ink"
              title={job.command}
            >
              {shortCommand(job.command)}
            </span>
            <span
              className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-soft"
              title={job.latest}
            >
              {job.latest}
            </span>
            {job.waiting && (
              <span className="shrink-0 text-[11.5px] text-muted-soft">
                agent is waiting
              </span>
            )}
            <span className="shrink-0 font-mono text-[11.5px] text-muted-soft tabular-nums">
              {clock(now - job.startedAt)}
            </span>
            {ref && (
              <button
                type="button"
                onClick={() => showJobRow(job.id, ref, openCommand)}
                className="shrink-0 cursor-pointer rounded-(--radius-sm) px-1.5 py-0.5 text-[11.5px] text-muted-ink transition-colors hover:bg-surface-strong hover:text-ink"
              >
                Show
              </button>
            )}
            <button
              type="button"
              onClick={() => stopJob(job.id)}
              className="shrink-0 cursor-pointer rounded-(--radius-sm) border border-hairline px-1.5 py-px text-[11.5px] text-muted-ink transition-colors hover:border-danger hover:text-danger"
            >
              Stop
            </button>
          </div>
        );
      })}
    </div>
  );
}
