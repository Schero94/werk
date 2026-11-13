import {parseMcpToolName, toolCallSubject} from '@n8n-loop/protocol';
import {useEffect, useState} from 'react';

import {CodePre} from '@/components/code-block';
import {FileTree} from '@/components/file-tree';
import {ChevronRightIcon, SpinnerIcon, XIcon} from '@/components/icons';
// From its own file: the changes index pulls in file-changes, which imports this feature back.
import {ChangeCard, ExcerptCard} from '@/features/changes/change-card';
import {McpLogo} from '@/features/mcp';
import {CommandTerminal} from '@/features/terminal';
import {cn} from '@/lib/utils';

import {type EditStrings, multiEditStrings} from './edit-input';
import {APP_TOOL_LABELS, progressLabel} from './group-items';
import type {Item} from './transcript-reducer';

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
  show_canvas: 'Canvas',
  show_preview: 'Preview',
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
  const [opened, setOpened] = useState(false);
  const path = toolCallSubject(item.input) ?? '';

  return (
    <details
      className="group/tool type-small"
      onToggle={e => e.currentTarget.open && setOpened(true)}
    >
      <summary className="group/summary flex cursor-pointer list-none items-center gap-2 rounded-(--radius-sm) py-1.5 pr-2.5 pl-1.5 text-muted-ink transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-soft [&::-webkit-details-marker]:hidden">
        {item.status === 'error' && (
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
            ) : (
              toolSubject(item.tool, item.input) || item.summary
            )}
          </span>
        )}
        {item.status === 'running' && <RunningIndicator />}
        <ChevronRightIcon
          size={12}
          className="shrink-0 opacity-0 transition-[rotate,opacity] duration-(--duration-fast) ease-(--ease-out) group-open/tool:rotate-90 group-open/tool:opacity-100 group-hover/summary:opacity-100"
        />
      </summary>
      {!opened ? null : item.tool === 'read_file' && item.status === 'ok' ? (
        <FileExcerpt output={item.output} path={path} />
      ) : item.tool === 'run_command' && commandInput(item.input) ? (
        <div className={RESULT_MARGIN}>
          <CommandTerminal
            {...commandInput(item.input)!}
            output={item.output}
            running={item.status === 'running'}
            failed={item.status === 'error'}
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
