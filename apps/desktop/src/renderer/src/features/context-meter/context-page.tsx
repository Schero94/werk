import type {ThreadContext} from '@rokura/protocol/host-api/types';
import {type ReactNode, useMemo, useState} from 'react';

import {usdCents} from '@/lib/cost';
import {cn} from '@/lib/utils';

import {compact, percent} from './context-model';
import {PromptItems} from './prompt-items';
import {
  analyseTurn,
  CACHE,
  SEGMENTS,
  type SegmentKey,
  type StepInfo,
  type TurnInfo,
} from './turn-model';
import {type Turn, turnsOf} from './use-thread-context';

/** What fills the model's context window for the selected message: its parts, the cache, each call, the largest pieces. */
export function ContextPage({
  context,
  error,
  turn,
  usageIndex,
}: {
  context: ThreadContext | null;
  error: string | null;
  turn: Turn | undefined;
  /** Index of the selected turn in `context.usage`. */
  usageIndex: number;
}) {
  const info = useMemo(() => {
    if (!context || !turn) return null;
    const turns = turnsOf(context.messages);
    const next = turns[turns.findIndex(t => t.user === turn.user) + 1];

    return analyseTurn(
      context,
      turn,
      context.usage[usageIndex] ?? [],
      next?.user ?? context.messages.length,
    );
  }, [context, turn, usageIndex]);

  return (
    <div className="mx-auto flex max-w-(--content-width) flex-col gap-3 px-6 pt-6 pb-10">
      {error ? (
        <p className="type-small text-error-ink">{error}</p>
      ) : !context ? (
        <p className="type-small text-muted-ink">Loading…</p>
      ) : !info ? (
        <p className="type-small text-muted-ink">No messages yet.</p>
      ) : (
        // Keyed by message, so switching messages starts with nothing filtered or hovered.
        <TurnView key={info.user} info={info} context={context} />
      )}
    </div>
  );
}

function TurnView({info, context}: {info: TurnInfo; context: ThreadContext}) {
  const [focus, setFocus] = useState<SegmentKey | null>(null);
  // The call everything below is about; the last one until another is clicked.
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked ?? info.steps.length - 1;
  const step = info.steps[index];
  // The turn as seen from the picked call: its parts, its cache and its prompt.
  const scoped = useMemo<TurnInfo>(
    () =>
      step
        ? {
            ...info,
            sizes: step.parts,
            cache: step.cache,
            total: Math.max(
              Object.values(step.parts).reduce((a, b) => a + b, 0),
              1,
            ),
            end: step.end,
            replaced: step.replaced,
            observations: step.observations,
            scale: step.scale,
          }
        : info,
    [info, step],
  );

  // Observations only get a place when the turn ran on them.
  const segments = SEGMENTS.filter(
    s => s.key !== 'memory' || info.sizes.memory > 0,
  );

  const calls = info.steps.length;
  const focused = SEGMENTS.find(s => s.key === focus);

  return (
    <>
      {/* The message this is about, as it reads in the thread. */}
      <div className="my-2 max-w-[80%] self-end rounded-[16px] bg-surface-card px-3.5 py-2 text-[14.5px] leading-[1.65] text-body-strong">
        <span className="line-clamp-3">{info.text || '(empty message)'}</span>
      </div>

      {calls === 0 ? (
        <p className="px-1.5 type-small text-muted-soft">
          The agent hasn't answered this message yet.
        </p>
      ) : (
        <>
          <div className="flex items-baseline gap-2 pt-1">
            <span className="text-[28px] leading-none font-semibold text-ink tabular-nums">
              {compact(info.steps.at(-1)!.input)}
            </span>
            <span className="type-small text-muted-ink">
              tokens in the window
            </span>
            <span className="ml-auto type-small text-muted-soft tabular-nums">
              {calls} {calls === 1 ? 'call' : 'calls'} ·{' '}
              {compact(info.outTokens)} out
              {context.pricing ? ` · ${usdCents(info.cost)}` : ''}
            </span>
          </div>

          <div className="flex flex-col gap-4 pt-1">
            <Breakdown
              title="What's in it"
              parts={segments.map(s => ({...s, value: scoped.sizes[s.key]}))}
              total={scoped.total}
              active={focus}
              onPick={k => setFocus(focus === k ? null : (k as SegmentKey))}
            />
          </div>

          {calls > 1 && (
            <PerCall
              steps={info.steps}
              segments={segments}
              selected={index}
              onSelect={i => setPicked(i === info.steps.length - 1 ? null : i)}
            />
          )}

          <Divider>Call {index + 1} · what it did</Divider>
          <PromptItems
            key={`did:${index}`}
            info={scoped}
            context={context}
            focus={null}
            step={step}
          />

          <Divider>
            Call {index + 1} · what it was sent
            {focused ? ` · ${focused.label.toLowerCase()}` : ''}
          </Divider>
          <PromptItems
            key={`sent:${index}`}
            info={scoped}
            context={context}
            focus={focus}
          />
        </>
      )}
    </>
  );
}

/** The transcript's dotted divider with a caption in the middle. */
function Divider({children}: {children: ReactNode}) {
  return (
    <div className="flex items-center gap-3 py-1 type-caption text-muted-soft">
      <span className="h-px flex-1 border-hairline border-t border-dotted" />
      {children}
      <span className="h-px flex-1 border-hairline border-t border-dotted" />
    </div>
  );
}

interface Part {
  key: string;
  label: string;
  color: string;
  value: number;
}

/** A coloured dot, a label and its tokens, as a legend entry. */
function Legend({parts, total}: {parts: Part[]; total?: number}) {
  return (
    <>
      {parts.map(p => (
        <span
          key={p.key}
          className="inline-flex items-center gap-1.5 px-1.5 py-[3px] text-muted-soft"
        >
          <LegendBody part={p} total={total} />
        </span>
      ))}
    </>
  );
}

function LegendBody({part, total}: {part: Part; total?: number}) {
  return (
    <>
      <span className={cn('size-1.5 rounded-full opacity-75', part.color)} />
      {part.label}
      <span className="font-mono text-[11.5px] text-muted-ink">
        {compact(part.value)}
      </span>
      {total !== undefined && (
        <span className="font-mono text-[11.5px] text-muted-soft">
          {percent(part.value, total)}
        </span>
      )}
    </>
  );
}

/** A labelled bar split into parts, each part's tokens and share beneath it; pickable when `onPick` is given. */
function Breakdown({
  title,
  parts,
  total,
  active,
  onPick,
  note,
}: {
  title: string;
  parts: Part[];
  total: number;
  active?: string | null;
  onPick?: (key: string) => void;
  note?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 type-small">
        <span className="text-muted-ink">{title}</span>
        {note && (
          <span className="font-mono text-[11.5px] text-muted-soft tabular-nums">
            {note}
          </span>
        )}
      </div>
      <div className="flex h-2 gap-px overflow-hidden rounded-(--radius-pill) bg-surface-card">
        {parts.map(p =>
          p.value > 0 ? (
            <div
              key={p.key}
              className={cn(
                'h-full min-w-0.5 opacity-75 transition-opacity duration-(--duration-fast) ease-(--ease-out)',
                p.color,
                active && active !== p.key && 'opacity-20',
              )}
              style={{width: `${(p.value / Math.max(total, 1)) * 100}%`}}
            />
          ) : null,
        )}
      </div>
      <div className="-ml-1.5 flex flex-wrap gap-0.5 type-small tabular-nums">
        {onPick ? (
          parts.map(p => (
            <button
              type="button"
              key={p.key}
              aria-pressed={active === p.key}
              onClick={() => onPick(p.key)}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-(--radius-sm) px-1.5 py-[3px] text-muted-soft transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:text-ink',
                active === p.key && 'bg-surface-soft text-ink',
              )}
            >
              <LegendBody part={p} total={total} />
            </button>
          ))
        ) : (
          <Legend parts={parts} total={total} />
        )}
      </div>
    </div>
  );
}

type View = 'contents' | 'cache';

/** Each call's prompt as a stacked bar, by part or by cache; hovering one previews its numbers, clicking selects it. */
function PerCall({
  steps,
  segments,
  selected,
  onSelect,
}: {
  steps: StepInfo[];
  segments: readonly (typeof SEGMENTS)[number][];
  selected: number;
  onSelect: (index: number) => void;
}) {
  const [view, setView] = useState<View>('contents');
  const [hover, setHover] = useState<number | null>(null);
  const peak = Math.max(...steps.map(s => s.input), 1);
  const shown = steps[hover ?? selected]!;
  const lit = hover ?? selected;
  const stack = (s: StepInfo): Part[] =>
    view === 'contents'
      ? segments.map(x => ({...x, value: s.parts[x.key]}))
      : CACHE.map(x => ({...x, value: s.cache[x.key]}));

  return (
    <>
      <Divider>Per call</Divider>
      <div className="flex items-center justify-between gap-3">
        <div className="flex rounded-(--radius-control) bg-surface-soft p-0.5 ring-1 ring-hairline-soft">
          {(['contents', 'cache'] as const).map(v => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn(
                'h-6 cursor-pointer rounded-[calc(var(--radius-control)-2px)] px-2.5 type-caption font-medium text-muted-ink',
                'transition-[background-color,color,box-shadow] duration-(--duration-fast) ease-(--ease-out) hover:text-ink',
                view === v &&
                  'bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-hairline-soft',
              )}
            >
              {v === 'contents' ? 'Contents' : 'Cache'}
            </button>
          ))}
        </div>
        <span className="flex min-w-0 items-baseline gap-2 type-small">
          <span className="shrink-0 text-muted-soft">Call {shown.n}</span>
          <span className="min-w-0 truncate font-mono text-[12px] font-medium text-ink">
            {shown.calls.join(', ') || 'reply'}
          </span>
          <span className="shrink-0 font-mono text-[11.5px] text-muted-ink tabular-nums">
            {compact(shown.input)}
            {shown.cost ? ` · ${usdCents(shown.cost.total)}` : ''}
          </span>
        </span>
      </div>
      <div
        className="flex h-24 items-end gap-[3px] px-1.5"
        onMouseLeave={() => setHover(null)}
      >
        {steps.map((s, i) => (
          <button
            type="button"
            key={s.n}
            aria-label={`Call ${s.n}`}
            aria-pressed={selected === i}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={() => onSelect(i)}
            className={cn(
              'flex min-w-0 flex-1 origin-bottom animate-[bar-grow_520ms_var(--ease-out)_both] cursor-pointer flex-col-reverse gap-px overflow-hidden rounded-t-[3px] border-0 bg-transparent p-0 transition-opacity duration-(--duration-fast) ease-(--ease-out)',
              lit !== i && 'opacity-40',
            )}
            style={{
              height: `${(s.input / peak) * 100}%`,
              animationDelay: `${Math.min(i, 30) * 12}ms`,
            }}
          >
            {stack(s).map(x => (
              <div
                key={x.key}
                className={cn('w-full shrink-0 opacity-75', x.color)}
                style={{height: `${(x.value / Math.max(s.input, 1)) * 100}%`}}
              />
            ))}
          </button>
        ))}
      </div>
      <div className="-ml-1.5 flex flex-wrap gap-0.5 type-small tabular-nums">
        <Legend parts={stack(shown)} />
      </div>
    </>
  );
}
