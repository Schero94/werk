import {
  parseMcpToolName,
  shortCommand,
  toolCallSubject,
} from '@n8n-loop/protocol';
import {useContext, useEffect, useRef, useState} from 'react';

import {CodePre} from '@/components/code-block';
import {FileTree} from '@/components/file-tree';
import {ChevronRightIcon, SpinnerIcon, XIcon} from '@/components/icons';
// From its own file: the changes index pulls in file-changes, which imports this feature back.
import {useArtifacts} from '@/features/artifacts/context';
import {ChangeCard, ExcerptCard} from '@/features/changes/change-card';
import {McpLogo} from '@/features/mcp';
import {CommandTerminal} from '@/features/terminal';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {type EditStrings, multiEditStrings} from './edit-input';
import {ExpandedContext, isOpen, setOpen, toolKey} from './expanded';
import {APP_TOOL_LABELS, progressLabel} from './group-items';
import {
  JOB_TOOLS,
  JobIndexContext,
  type JobRef,
  jobOfCall,
  showJobRow,
} from './job-refs';
import type {Item, JobInfo} from './transcript-reducer';

// Results line up with the status icon's left edge, i.e. the summary's left padding.
const RESULT_MARGIN = 'mt-1.5 mr-0 mb-2 ml-1.5';

/** What an MCP call was asked to do, on one line. */
function inputPreview(input: unknown): string {
  const subject = toolCallSubject(input);
  if (subject) return subject;
  if (!input || typeof input !== 'object') return '';
  const values = Object.values(input as Record<string, unknown>);
  const text = values.find((v): v is string => typeof v === 'string');

  return text ?? (values.length > 0 ? JSON.stringify(input) : '');
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Short labels for the built-in tools, shown in a muted column before what the call acted on. */
const TOOL_LABELS: Record<string, string> = {
  read_file: 'Read',
  list_files: 'List',
  run_command: 'Run',
  search: 'Search',
  grep: 'Search',
  write_file: 'Write',
  edit_file: 'Edit',
  multi_edit: 'Edit',
  show_page: 'Page',
  show_canvas: 'Page',
  show_preview: 'Page',
  spawn_agent: 'Agent',
  load_skill: 'Skill',
  ask_user: 'Ask',
  memory: 'Memory',
  read_history: 'History',
  browser_open: 'Open',
  browser_read: 'Read page',
  browser_click: 'Click',
  browser_type: 'Type',
  browser_navigate: 'Browse',
  browser_eval: 'Script',
  browser_screenshot: 'Screenshot',
  command_output: 'Wait',
  command_stop: 'Stop',
};

/** A tool's label: its short name when it has one, else its ID with words split and capitalized. */
function toolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? capitalize(tool.replace(/_/g, ' '));
}

/** The line range a read_file call asked for, e.g. ":40-89" or ":40+"; empty when it read from the top with no limit. */
function readRange(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const {offset, limit} = input as Record<string, unknown>;
  const start = typeof offset === 'number' && offset > 0 ? offset : 1;
  if (typeof limit === 'number' && limit > 0)
    return `:${start}-${start + limit - 1}`;

  return start > 1 ? `:${start}+` : '';
}

/** What the call acted on: the command, the search pattern, or the path (with the line range for reads). */
function toolSubject(tool: string, input: unknown): string {
  if (input && typeof input === 'object') {
    const {command, pattern} = input as Record<string, unknown>;
    if (typeof command === 'string') return command.split('\n')[0]!;
    if (typeof pattern === 'string') return pattern;
  }

  const subject = toolCallSubject(input) ?? '';

  return tool === 'read_file' && subject ? subject + readRange(input) : subject;
}

export function ToolRow({item}: {item: Extract<Item, {kind: 'tool'}>}) {
  const mcp = parseMcpToolName(item.tool);
  const appLabel = APP_TOOL_LABELS[item.tool];
  // The result mounts on first open and stays: React renders closed <details> content anyway, and an edit's
  // diff is a Monaco editor, too heavy to build for every call in a long thread.
  // Open state lives in the transcript's store, so the row stays open when the finished turn's fold remounts it.
  const expanded = useContext(ExpandedContext);
  const keys = [toolKey(item.id)];
  const [opened, setOpened] = useState(() => isOpen(expanded, keys));
  const path = toolCallSubject(item.input) ?? '';
  const {openCommand} = useArtifacts();
  const command = item.tool === 'run_command' ? commandInput(item.input) : null;
  const shown = command ? commandState(item) : null;
  const job = shown?.job;
  const status = shown?.status ?? item.status;
  const details = useRef<HTMLDetailsElement>(null);
  const jobs = useContext(JobIndexContext);
  // A wait or stop names the command it acted on, and links to that command's row.
  const actedOn = JOB_TOOLS.has(item.tool)
    ? jobOfCall(item, jobs.waitingId)
    : undefined;

  const ref = actedOn ? jobs.byId.get(actedOn) : undefined;
  // A command left running in the background opens once, so its output streams in view.
  const jobId = job?.state === 'running' ? job.id : undefined;
  useEffect(() => {
    if (jobId && details.current && !details.current.open)
      details.current.open = true;
  }, [jobId]);

  return (
    <details
      ref={details}
      data-job-id={job?.id}
      className="group/tool type-small"
      open={isOpen(expanded, keys)}
      onToggle={e => {
        // React also runs this for <details> nested in the result.
        if (e.target !== e.currentTarget) return;
        setOpen(expanded, keys, e.currentTarget.open);
        if (e.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="group/summary flex cursor-pointer list-none items-center gap-2 rounded-(--radius-sm) py-1.5 pr-2.5 pl-1.5 text-muted-ink transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-soft [&::-webkit-details-marker]:hidden">
        {status === 'error' && (
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-warning-soft text-warning-ink">
            <XIcon size={12} />
          </span>
        )}
        {mcp ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-semibold text-ink">
            <McpLogo server={mcp.server} />
            {mcp.tool}
          </span>
        ) : appLabel ? (
          <span className="min-w-0 truncate text-[12.5px] font-semibold text-ink">
            {item.writing || item.status === 'running'
              ? capitalize(progressLabel(item.tool))
              : (item.summary ?? capitalize(appLabel))}
          </span>
        ) : (
          <span className="min-w-14 shrink-0 text-[12px] whitespace-nowrap text-muted-soft">
            {toolLabel(item.tool)}
          </span>
        )}
        {mcp || appLabel ? (
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-soft">
            {mcp && item.writing ? (
              <span className="animate-thinking">
                {capitalize(progressLabel(item.tool))}
              </span>
            ) : mcp ? (
              inputPreview(item.input)
            ) : (
              ''
            )}
          </span>
        ) : (
          <span
            className="min-w-0 flex-1 truncate font-mono text-[12px] font-medium text-ink"
            title={item.summary}
          >
            {item.writing ? (
              <span className="animate-thinking font-sans font-normal text-muted-soft">
                {capitalize(progressLabel(item.tool))}
              </span>
            ) : JOB_TOOLS.has(item.tool) ? (
              jobCallSubject(item, ref)
            ) : (
              toolSubject(item.tool, item.input) || item.summary
            )}
          </span>
        )}
        {job ? (
          <JobStatus job={job} />
        ) : (
          item.status === 'running' && <RunningIndicator />
        )}
        {actedOn && ref && (
          <button
            type="button"
            onClick={e => {
              e.preventDefault();
              showJobRow(actedOn, ref, openCommand);
            }}
            className={cn(
              'shrink-0 cursor-pointer rounded-(--radius-sm) px-1.5 py-px text-[11.5px] text-muted-soft transition-colors hover:bg-surface-strong hover:text-ink',
              item.status !== 'running' && 'ml-auto',
            )}
          >
            Show command
          </button>
        )}
        <ChevronRightIcon
          size={12}
          className="shrink-0 opacity-0 transition-[rotate,opacity] duration-(--duration-fast) ease-(--ease-out) group-open/tool:rotate-90 group-open/tool:opacity-100 group-hover/summary:opacity-100"
        />
      </summary>
      {!opened ? null : item.tool === 'read_file' && item.status === 'ok' ? (
        <FileExcerpt output={item.output} path={path} />
      ) : command ? (
        <div className={RESULT_MARGIN}>
          <CommandTerminal
            {...command}
            output={shown!.output}
            streamed={shown!.streamed}
            running={status === 'running'}
            failed={status === 'error'}
            onOpenTab={
              openCommand && (() => openCommand(item.id, command.command))
            }
          />
        </div>
      ) : item.tool === 'list_files' && item.status === 'ok' ? (
        <FileTree className={RESULT_MARGIN} output={item.output} />
      ) : item.tool === 'edit_file' &&
        item.status === 'ok' &&
        editStrings(item.input) ? (
        <EditDiff path={path} input={editStrings(item.input)!} />
      ) : item.tool === 'multi_edit' &&
        item.status === 'ok' &&
        multiEditStrings(item.input).length > 0 ? (
        <EditDiff path={path} input={multiEditStrings(item.input)} />
      ) : (
        <CodePre className={RESULT_MARGIN}>
          {item.output || JSON.stringify(item.input, null, 2)}
        </CodePre>
      )}
    </details>
  );
}

/**
 * What a wait or stop acted on: the command's short name while it runs, then the tool's summary ("Waited for
 * fake-build.sh · exited 0 after 0:36"), which names it too.
 */
function jobCallSubject(
  item: Extract<Item, {kind: 'tool'}>,
  ref: JobRef | undefined,
): string {
  const name = ref ? (ref.description ?? shortCommand(ref.command)) : undefined;
  if (item.status === 'running') return name ?? 'background command';

  return item.summary ?? name ?? '';
}

/**
 * A background command's state at the row's right end: a "background" tag, then while it runs a live dot, the time
 * since it started (from the job, so it's right after a reload), whether the agent is waiting on it, and Stop.
 */
function JobStatus({job}: {job: JobInfo}) {
  const running = job.state === 'running';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, [running]);

  const ended =
    job.state === 'exited'
      ? `exit ${job.exitCode ?? '?'}`
      : job.state === 'stopped'
        ? job.stoppedBy === 'user'
          ? 'stopped'
          : 'stopped by the agent'
        : 'ended when the app closed';

  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-2 text-muted-soft">
      <span className="rounded-(--radius-sm) bg-surface-strong px-1.5 py-px text-[10.5px] font-medium tracking-wide text-muted-ink uppercase">
        background
      </span>
      {running ? (
        <>
          {job.waiting && (
            <span className="text-[11.5px]">agent is waiting</span>
          )}
          <span className="relative inline-flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-success" />
          </span>
          <span className="font-mono text-[11.5px] tabular-nums">
            {clock(now - job.startedAt)}
          </span>
          <button
            type="button"
            onClick={e => {
              // Inside the summary: stopping mustn't also open or close the row.
              e.preventDefault();
              stopJob(job.id);
            }}
            className="cursor-pointer rounded-(--radius-sm) border border-hairline px-1.5 py-px text-[11.5px] text-muted-ink transition-colors hover:border-danger hover:text-danger"
          >
            Stop
          </button>
        </>
      ) : (
        <span
          className={cn(
            'font-mono text-[11.5px]',
            job.state === 'exited' && job.exitCode !== 0 && 'text-danger',
          )}
        >
          {ended}
          {job.endedAt !== undefined &&
            ` · ${clock(job.endedAt - job.startedAt)}`}
        </span>
      )}
    </span>
  );
}

/** "3:25", "1:02:07": how long a command has run. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');

  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** A running call's spinner and the seconds since this row mounted, at the row's right end. */
function RunningIndicator() {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100);

    return () => clearInterval(timer);
  }, []);

  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-muted-soft">
      <SpinnerIcon size={12} />
      <span className="font-mono text-[11.5px] tabular-nums">
        {((now - start) / 1000).toFixed(1)}s
      </span>
    </span>
  );
}

/**
 * What a run_command call's terminal shows: the call's own result, or for a command left running in the background,
 * what the command printed and how it ended.
 */
export function commandState(item: Extract<Item, {kind: 'tool'}>): {
  output: string;
  /** How many characters streamed in all while it runs; see the item's `streamed`. */
  streamed?: number;
  status: 'running' | 'ok' | 'error';
  job?: JobInfo;
} {
  const {job} = item;
  if (!job)
    return {
      output: item.output,
      status: item.status,
      ...(item.status === 'running' &&
        item.streamed !== undefined && {streamed: item.streamed}),
    };
  if (job.state === 'running')
    return {
      output: job.output,
      status: 'running',
      job,
      ...(job.streamed !== undefined && {streamed: job.streamed}),
    };
  const ending =
    job.state === 'exited'
      ? `exit code ${job.exitCode ?? 'null'}`
      : job.state === 'stopped'
        ? job.stoppedBy === 'user'
          ? 'stopped by you'
          : 'stopped by the agent'
        : 'ended when the app closed';

  return {
    output: `${job.output.replace(/\s+$/, '') || '(no output)'}\n\n[${ending}]`,
    status: job.state === 'exited' && job.exitCode !== 0 ? 'error' : 'ok',
    job,
  };
}

/** Stops a command running in the background. */
export function stopJob(jobId: string): void {
  void host.send({type: 'job.stop', jobId});
}

/** A run_command call's command and working directory, or null when the input isn't one. */
export function commandInput(
  input: unknown,
): {command: string; cwd?: string} | null {
  if (!input || typeof input !== 'object') return null;
  const {command, cwd} = input as Record<string, unknown>;
  if (typeof command !== 'string') return null;

  return {command, cwd: typeof cwd === 'string' && cwd ? cwd : undefined};
}

export function editStrings(
  input: unknown,
): {oldString: string; newString: string} | null {
  if (!input || typeof input !== 'object') return null;
  const {old_string, new_string} = input as Record<string, unknown>;
  if (typeof old_string !== 'string' || typeof new_string !== 'string')
    return null;

  return {oldString: old_string, newString: new_string};
}

/**
 * An edit_file call's change, or a multi_edit call's edits, as the Changes page shows a file. The header carries the
 * path and line counts, so the tool's "Edited …" message isn't repeated under it.
 */
export function EditDiff({
  path,
  input,
}: {
  path: string;
  input: EditStrings | EditStrings[];
}) {
  return (
    <div className={RESULT_MARGIN}>
      <ChangeCard path={path} edits={Array.isArray(input) ? input : [input]} />
    </div>
  );
}

const NUMBERED_LINE = /^\s*(\d+)\|(.*)$/;

/**
 * read_file output is "    12|code" lines, optionally followed by a "[N more lines…]" note. The lines show as the
 * Changes page shows a file: the same card and the same Monaco view, numbered from where the read started.
 */
export function FileExcerpt({output, path}: {output: string; path: string}) {
  const lines = output.split('\n');
  const matches = lines.map(l => NUMBERED_LINE.exec(l));
  const first = matches.findIndex(Boolean);
  if (first === -1)
    return <CodePre className={RESULT_MARGIN}>{output}</CodePre>;

  let end = first;
  while (end < matches.length && matches[end]) end++;
  const code = matches
    .slice(first, end)
    .map(m => m![2])
    .join('\n');

  const note = lines.slice(end).join('\n').trim();

  return (
    <div>
      <div className={RESULT_MARGIN}>
        <ExcerptCard
          path={path}
          code={code}
          startLine={Number(matches[first]![1])}
        />
      </div>
      {note && (
        <p className={cn(RESULT_MARGIN, 'type-caption text-muted-ink')}>
          {note}
        </p>
      )}
    </div>
  );
}
