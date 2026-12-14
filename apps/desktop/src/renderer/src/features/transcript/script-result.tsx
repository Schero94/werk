import type {ScriptStep, ToolFileEdit} from '@n8n-loop/protocol';
import {type ReactElement, useState} from 'react';

import {CodeBlock, CodePre} from '@/components/code-block';
import {ChevronRightIcon} from '@/components/icons';
import {ChangeCard} from '@/features/changes/change-card';
import {cn} from '@/lib/utils';

import type {Item} from './transcript-reducer';

type ScriptItem = Extract<Item, {kind: 'tool'}>;

function parseOutput(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function print(value: unknown) {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function count(n: number, unit: string) {
  const suffix = unit === 'match' ? 'es' : 's';

  return n + ' ' + unit + (n === 1 ? '' : suffix);
}

function stepStatus(step: ScriptStep) {
  if (step.status === 'running') return 'Unfinished';
  if (step.exitCode !== undefined) return 'Exit ' + step.exitCode;
  if (step.status === 'error') return 'Failed';

  if (step.count !== undefined) {
    const units: Record<string, string> = {search: 'match', read_file: 'line'};

    return count(step.count, units[step.tool] ?? 'file');
  }

  return 'Done';
}

function returnSummary(value: unknown): string {
  if (typeof value === 'string') {
    const lines = value.split('\n');

    return lines.length > 1 ? count(lines.length, 'line') : value.slice(0, 60);
  }

  if (Array.isArray(value)) return count(value.length, 'item');

  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);

    return keys.length <= 3 ? keys.join(', ') : count(keys.length, 'field');
  }

  return String(value);
}

function isPrimitiveArray(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.every(x => x === null || typeof x !== 'object')
  );
}

function ReadableValue({value}: {value: unknown}): ReactElement {
  if (typeof value === 'string') {
    return <CodePre className="border-0 bg-transparent py-2">{value}</CodePre>;
  }

  if (Array.isArray(value)) {
    if (value.every(v => typeof v === 'string')) {
      return (
        <div className="divide-y divide-hairline">
          {value.map((entry, idx) => (
            <div key={idx} className="px-2.5 py-2">
              <div className="mb-1 text-[11px] font-medium text-muted-soft">
                Output {idx + 1}
              </div>
              <pre className="overflow-x-auto font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-ink">
                {String(entry)}
              </pre>
            </div>
          ))}
        </div>
      );
    }

    return (
      <CodePre className="border-0 bg-transparent py-2">
        {JSON.stringify(value, null, 2)}
      </CodePre>
    );
  }

  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);

    return (
      <div className="space-y-2 px-2.5 py-2">
        {entries.map(([k, v]) => {
          const multiline = typeof v === 'string' && v.includes('\n');
          const inlineArray = isPrimitiveArray(v);
          const complex = v !== null && typeof v === 'object' && !inlineArray;

          return (
            <div key={k} className="space-y-1">
              <div className="flex items-baseline gap-2">
                <span className="shrink-0 font-mono text-[11.5px] font-medium text-muted-soft">
                  {k}
                </span>
                {!multiline && !complex && (
                  <span className="min-w-0 font-mono text-[11.5px] text-ink">
                    {inlineArray ? v.map(String).join(', ') : String(v)}
                  </span>
                )}
              </div>
              {multiline && (
                <pre className="rounded-(--radius-sm) bg-surface-muted px-2.5 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-ink">
                  {String(v)}
                </pre>
              )}
              {complex && (
                <pre className="rounded-(--radius-sm) bg-surface-muted px-2.5 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-ink">
                  {JSON.stringify(v, null, 2)}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <CodePre className="border-0 bg-transparent py-2">{String(value)}</CodePre>
  );
}

function ReturnRow({value}: {value: unknown}): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-1 border-t border-hairline pt-1">
      <button
        type="button"
        aria-expanded={open}
        className={cn(
          'flex w-full cursor-pointer items-center gap-2 rounded-(--radius-sm) px-2 py-1.5 text-left text-muted-soft hover:bg-floor-hover',
          open && 'bg-floor-hover',
        )}
        onClick={() => setOpen(!open)}
      >
        <span className="w-3 shrink-0">
          <ChevronRightIcon size={12} className={open ? 'rotate-90' : ''} />
        </span>
        <span className="min-w-10 shrink-0">Return</span>
        <span className="min-w-0 flex-1 truncate text-ink">
          {returnSummary(value)}
        </span>
        <span className="shrink-0 text-muted-soft">
          {open ? 'Hide' : 'View'}
        </span>
      </button>
      {open && <ReadableValue value={value} />}
    </div>
  );
}

function isNonZeroExit(step: ScriptStep): boolean {
  return step.status === 'error' && step.exitCode !== undefined;
}

function InlineStep({
  step,
  label,
  edits,
  single,
  scriptOk,
}: {
  step: ScriptStep;
  label: string;
  edits: ToolFileEdit[];
  single: boolean;
  scriptOk?: boolean;
}) {
  const softExit = Boolean(scriptOk) && isNonZeroExit(step);
  const [open, setOpen] = useState(
    single || (step.status === 'error' && !softExit),
  );

  const changes = edits.filter(e => e.kind === 'edit');
  const expandable = !!step.output || changes.length > 0;
  const row = (
    <>
      <span className="w-3 shrink-0">
        {expandable && !single && (
          <ChevronRightIcon size={12} className={open ? 'rotate-90' : ''} />
        )}
      </span>
      <span className="min-w-10 shrink-0">{label}</span>
      <span
        className={cn(
          'min-w-0 flex-1 text-ink',
          open ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'truncate',
          step.tool === 'run_command' && 'font-mono',
        )}
      >
        {step.subject}
      </span>
      <span
        className={cn(
          'shrink-0',
          step.status === 'error' &&
            (softExit ? 'text-warning-ink' : 'text-danger'),
        )}
      >
        {stepStatus(step)}
      </span>
    </>
  );

  const style =
    'flex w-full items-center gap-2 rounded-(--radius-sm) px-2 py-1.5 text-left text-muted-soft';

  return (
    <div>
      {expandable && !single ? (
        <button
          type="button"
          aria-expanded={open}
          className={cn(
            style,
            'cursor-pointer hover:bg-floor-hover',
            open && 'bg-floor-hover',
          )}
          onClick={() => setOpen(!open)}
        >
          {row}
        </button>
      ) : (
        <div className={style} title={step.subject}>
          {row}
        </div>
      )}
      {open && step.output && (
        <CodePre className="border-0 bg-transparent py-2">
          {step.output}
        </CodePre>
      )}
      {open && changes.length > 0 && (
        <ChangeCard path={step.subject} edits={changes} />
      )}
    </div>
  );
}

function shellResult(result: unknown) {
  return result &&
    typeof result === 'object' &&
    'output' in result &&
    typeof result.output === 'string' &&
    'exitCode' in result
    ? result
    : null;
}

function decodeResult(output: string, shown: number) {
  const data = parseOutput(output);
  const payload =
    data && typeof data === 'object' && !Array.isArray(data) ? data : null;

  let result: unknown = data;
  if (payload && 'meta' in payload) result = undefined;
  if (payload && 'result' in payload) result = payload.result;
  const logs =
    payload && 'logs' in payload && Array.isArray(payload.logs)
      ? payload.logs.join('\n')
      : '';

  const timeout =
    payload !== null && 'timedOut' in payload && payload.timedOut === true;

  const shell = shellResult(result);
  const value = shell ? String(shell.output) : result;
  const text = shell ? String(shell.output) : print(result);

  const meta = payload && 'meta' in payload ? payload.meta : null;
  const calls =
    meta &&
    typeof meta === 'object' &&
    'calls' in meta &&
    typeof meta.calls === 'number'
      ? meta.calls
      : 0;

  return {
    data,
    logs,
    timeout,
    value,
    text,
    exitCode: shell?.exitCode,
    omitted: shown ? calls - shown : 0,
  };
}

function scriptStatus(item: ScriptItem, timeout: boolean, steps: ScriptStep[]) {
  if (timeout) return 'Timed out';
  if (item.stopped) return 'Stopped';
  if (item.status === 'error') return 'Script failed';
  if (item.status === 'running') return 'Running';
  if (
    item.input &&
    typeof item.input === 'object' &&
    'background' in item.input &&
    item.input.background
  )
    return 'Started in background';
  const softExits = steps.filter(isNonZeroExit).length;
  const failures = steps.filter(
    s => s.status === 'error' && !isNonZeroExit(s),
  ).length;

  const files = new Set(item.fileEdits?.map(e => e.path)).size;
  const summary = [
    files && count(files, 'file') + ' changed',
    steps.some(s => s.status === 'running') && 'Unfinished operations',
    failures && count(failures, 'step') + ' failed',
    softExits && count(softExits, 'non-zero exit'),
  ]
    .filter(Boolean)
    .join(' · ');

  return summary || 'Completed';
}

export function ScriptSummary({item}: {item: ScriptItem}): ReactElement | null {
  const steps = item.scriptSteps;
  if (!steps?.length) return null;
  const failed = steps.filter(s => s.status === 'error' && !isNonZeroExit(s));
  const timedOut = item.summary?.includes('(timed out after ');
  const timing = item.summary?.match(/\((\d+) calls?, (\d+ms)\)$/);
  let text = timing
    ? count(Number(timing[1]), 'call') + ' · ' + timing[2]
    : count(steps.length, 'call');

  if (failed.length)
    text =
      steps.length === 1 && steps[0]
        ? stepStatus(steps[0])
        : count(failed.length, 'step') + ' failed';
  if (timedOut) text = 'Timed out';

  return (
    <span
      className={cn(
        'shrink-0 text-[12px]',
        failed.length || timedOut ? 'text-danger' : 'text-muted-soft',
      )}
    >
      {text}
    </span>
  );
}

export function ScriptResult({
  item,
  label,
}: {
  item: ScriptItem;
  label: (tool: string) => string;
}): ReactElement {
  const [view, setView] = useState('');
  const code =
    item.input &&
    typeof item.input === 'object' &&
    'code' in item.input &&
    typeof item.input.code === 'string'
      ? item.input.code
      : '';

  const steps = item.scriptSteps ?? [];
  const {data, logs, timeout, value, text, exitCode, omitted} = decodeResult(
    item.output,
    steps.length,
  );

  const status = scriptStatus(item, timeout, steps);
  const failed =
    timeout ||
    item.status === 'error' ||
    steps.some(s => s.status === 'error' && !isNonZeroExit(s));

  const repeated = steps.some(s => s.output === text);
  const hasReturn =
    value !== undefined && value !== null && value !== '' && !repeated;

  return (
    <div className="mt-1.5 mb-2 ml-1.5 overflow-hidden rounded-(--radius-card) border border-hairline text-[12px] text-ink">
      <div className="flex items-center gap-3 border-b border-hairline px-3 py-2">
        <span className={cn('flex-1', failed && 'text-danger')}>
          {status}
          {exitCode != null && !steps.length
            ? ' · Exit ' + String(exitCode)
            : ''}
        </span>
        {[
          code && 'Script',
          item.output && (typeof data === 'string' ? 'Raw' : 'Raw JSON'),
        ]
          .filter(Boolean)
          .map(v => (
            <button
              key={v}
              type="button"
              className="cursor-pointer text-muted-soft hover:text-ink"
              onClick={() => setView(view === v ? '' : v)}
            >
              {view === v ? 'Back' : v}
            </button>
          ))}
      </div>
      {view === 'Script' && (
        <CodeBlock language="javascript" code={code} wrap />
      )}{' '}
      {view && view !== 'Script' && <CodePre>{print(data)}</CodePre>}{' '}
      {!view && (
        <div className="p-1.5">
          {steps.map((step, i) => {
            // Without an operation id, a repeated edit to the same file cannot be attributed reliably.
            const editable =
              step.status === 'ok' &&
              (step.tool === 'edit_file' || step.tool === 'multi_edit');

            const unique =
              editable &&
              steps.filter(
                s =>
                  s.subject === step.subject &&
                  (s.tool === 'edit_file' || s.tool === 'multi_edit'),
              ).length === 1;

            return (
              <InlineStep
                key={i}
                step={step}
                label={step.tool === 'call_tool' ? 'Call' : label(step.tool)}
                edits={
                  unique
                    ? (item.fileEdits?.filter(e => e.path === step.subject) ??
                      [])
                    : []
                }
                single={steps.length === 1}
                scriptOk={!timeout && item.status === 'ok'}
              />
            );
          })}
          {omitted > 0 && (
            <p className="px-2 text-muted-soft">
              {count(omitted, 'additional call')} not shown
            </p>
          )}
          {logs && <CodePre>{logs}</CodePre>}
          {hasReturn &&
            (steps.length > 0 ? (
              <ReturnRow value={value} />
            ) : (
              <ReadableValue value={value} />
            ))}
        </div>
      )}
    </div>
  );
}
