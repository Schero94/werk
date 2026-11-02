import type {ContextTool} from '@rokura/protocol/host-api/types';
import {type ReactNode, type SyntheticEvent, useState} from 'react';

import {CodePre} from '@/components/code-block';
import {cn} from '@/lib/utils';

export function json(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? '';
}

/** Rough token count from characters, the same ~4 chars per token the context meter assumes. */
export function tokens(chars: number): number {
  return Math.round(chars / 4);
}

export function compact(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;

  return `${k >= 100 ? Math.round(k) : Math.round(k * 10) / 10}K`;
}

/** "~1.2K tokens" for a number of characters. */
export const approx = (chars: number) => `~${compact(tokens(chars))}`;

/**
 * Renders a <details> body only once it has been opened. React renders closed <details> content anyway,
 * and every step holds the whole conversation with highlighted code, so eager rendering made switching messages slow.
 */
export function useOpened(initiallyOpen = false) {
  const [opened, setOpened] = useState(initiallyOpen);

  const onToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    if (e.currentTarget.open) setOpened(true);
  };

  return [opened, onToggle] as const;
}

export function Collapsible({
  title,
  meta,
  color,
  open,
  badge,
  children,
}: {
  title: ReactNode;
  meta?: string;
  color?: string;
  open?: boolean;
  badge?: ReactNode;
  children: ReactNode;
}) {
  const [opened, onToggle] = useOpened(open);

  return (
    <details
      open={open}
      onToggle={onToggle}
      className="group/c rounded-(--radius-control) border border-hairline-soft"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 type-small [&::-webkit-details-marker]:hidden">
        <span className="text-muted-ink transition-transform group-open/c:rotate-90">
          ›
        </span>
        {color && (
          <span className={cn('size-2.5 shrink-0 rounded-[3px]', color)} />
        )}
        <span className="min-w-0 truncate text-ink">{title}</span>
        {badge}
        {meta && (
          <span className="ml-auto shrink-0 type-caption text-muted-ink tabular-nums">
            {meta}
          </span>
        )}
      </summary>
      {opened && <div className="px-3 pb-3">{children}</div>}
    </details>
  );
}

/** A small label for a state, e.g. "called ×2". */
export function Pill({
  tone = 'muted',
  children,
}: {
  tone?: 'muted' | 'blue' | 'green' | 'amber';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-(--radius-pill) px-1.5 py-px type-caption font-medium whitespace-nowrap',
        tone === 'muted' && 'bg-surface-card text-muted-ink',
        tone === 'blue' && 'bg-[#3d86d9]/12 text-[#2a6cb8]',
        tone === 'green' && 'bg-success-soft text-success-ink',
        tone === 'amber' && 'bg-warning-soft text-warning-ink',
      )}
    >
      {children}
    </span>
  );
}

/** A tool that opens to its description and input schema. */
export function ToolDetails({
  tool,
  badge,
}: {
  tool: ContextTool;
  badge?: ReactNode;
}) {
  const [opened, onToggle] = useOpened();

  return (
    <details onToggle={onToggle} className="group/t rounded-(--radius-xs)">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-(--radius-xs) px-1.5 py-1 type-small hover:bg-surface-soft [&::-webkit-details-marker]:hidden">
        <span className="w-3 shrink-0 text-center text-muted-ink transition-transform group-open/t:rotate-90">
          ›
        </span>
        <span className="shrink-0 font-mono text-[12px] text-ink">
          {tool.name}
        </span>
        <span className="min-w-0 truncate type-caption text-muted-ink">
          {firstLine(tool.description)}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {badge}
        </span>
      </summary>
      {opened && (
        <div className="py-1.5 pl-6">
          <p className="mb-2 type-caption whitespace-pre-wrap text-body">
            {tool.description}
          </p>
          <CodePre>{json(tool.schema)}</CodePre>
        </div>
      )}
    </details>
  );
}

const firstLine = (text: string) =>
  text.split('\n')[0]!.replace(/\s+/g, ' ').slice(0, 160);

/** A titled block of the page, with an optional line under the title. */
export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h3 className="m-0 type-body-strong text-ink">{title}</h3>
        {hint && <p className="m-0 type-caption text-muted-ink">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** "Message 3, step 2", as the page names a place in the thread. */
export function where(p: {turn: number; step: number}): string {
  return p.step === 0
    ? `Message ${p.turn + 1}`
    : `Message ${p.turn + 1}, step ${p.step}`;
}
