import type {ContextBreakdown} from '@rokura/protocol';

import {ComposerTab} from '@/components/composer-tab';
import {ComposeIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {McpLogo} from '@/features/mcp';
import {cn} from '@/lib/utils';

const WARN_AT = 0.7;
const CRITICAL_AT = 0.9;

const SLICES = [
  {
    key: 'system',
    label: 'System prompt',
    hint: 'Instructions and workspace info',
  },
  {
    key: 'tools',
    label: 'Built-in tools',
    hint: 'Read, edit, search and run commands',
  },
  {key: 'skills', label: 'Skills', hint: 'Skill list and loader'},
  {key: 'mcp', label: 'MCP servers', hint: 'Connected server tools'},
  {key: 'rules', label: 'Project rules', hint: 'AGENTS.md and similar files'},
  {
    key: 'conversation',
    label: 'Conversation',
    hint: 'Messages, tool calls and results',
  },
] as const;

type SliceKey = (typeof SLICES)[number]['key'];

const SLICE_COLOR: Record<SliceKey, string> = {
  system: 'bg-[#8d8d8d]',
  tools: 'bg-[#7a4ea3]',
  skills: 'bg-[#d98a3d]',
  mcp: 'bg-[#3d86d9]',
  rules: 'bg-[#3c8f55]',
  conversation: 'bg-[#cbb6ff]',
};

const LEVEL_COLOR = {
  ok: 'text-body',
  warn: 'text-warning-ink',
  critical: 'text-error-ink',
} as const;

function usage(contextTokens: number, contextWindow: number) {
  const ratio =
    contextWindow > 0 ? Math.min(contextTokens / contextWindow, 1) : 0;

  const level: keyof typeof LEVEL_COLOR =
    ratio >= CRITICAL_AT ? 'critical' : ratio >= WARN_AT ? 'warn' : 'ok';

  return {ratio, percent: Math.round(ratio * 100), level};
}

/** The ring beside the send button. Toggles the context panel above the composer. */
export function ContextToggle({
  contextTokens,
  contextWindow,
  open,
  onToggle,
}: {
  contextTokens: number;
  contextWindow: number;
  open: boolean;
  onToggle: () => void;
}) {
  const {ratio, percent, level} = usage(contextTokens, contextWindow);

  return (
    <button
      type="button"
      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-soft aria-expanded:bg-surface-soft"
      aria-label={`Context ${percent}% full`}
      aria-expanded={open}
      title={open ? 'Hide context usage' : 'Show context usage'}
      onClick={onToggle}
    >
      <Ring ratio={ratio} level={level} />
    </button>
  );
}

export function ContextPanel({
  contextTokens,
  contextWindow,
  breakdown,
  onNewChat,
  onShowDetails,
}: {
  contextTokens: number;
  contextWindow: number;
  breakdown: ContextBreakdown | null;
  onNewChat: () => void;
  onShowDetails: () => void;
}) {
  const {percent, level} = usage(contextTokens, contextWindow);
  const rows = slices(contextTokens, breakdown);
  const free = Math.max(contextWindow - contextTokens, 0);

  return (
    // A composer tab like the changes bar, so the strips above the composer stack the same way: each covers the tail
    // of the one before and tucks its own under the next. The bottom padding is the 14px it shows plus the 18px tail.
    <ComposerTab
      role="region"
      aria-label="Context usage"
      className="animate-context-open gap-3 px-4 pt-3.5 pb-[32px]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="type-body-strong text-ink">Context usage</span>
          <span className="type-caption text-muted-ink tabular-nums">
            ~{compact(contextTokens)} of {compact(contextWindow)} tokens ·{' '}
            {compact(free)} free
          </span>
        </div>
        <span
          className={cn('type-body-strong tabular-nums', LEVEL_COLOR[level])}
        >
          {percent}%
        </span>
      </div>

      <div
        className="flex h-2 gap-px overflow-hidden rounded-(--radius-pill) bg-surface-card"
        aria-hidden
      >
        {rows.map(row => (
          <div
            key={row.key}
            className={cn('h-full min-w-0.5', SLICE_COLOR[row.key])}
            style={{width: `${(row.tokens / contextWindow) * 100}%`}}
          />
        ))}
      </div>

      {rows.length > 0 && (
        <ul className="flex list-none flex-col gap-0.5 p-0 type-small text-body">
          {rows.map(row => (
            <li key={row.key} className="flex flex-col">
              <div className="grid grid-cols-[10px_1fr_auto_34px] items-center gap-2.5 rounded-(--radius-xs) px-1 py-1">
                <span
                  className={cn('size-2.5 rounded-[3px]', SLICE_COLOR[row.key])}
                />
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="shrink-0 text-ink">{row.label}</span>
                  <span className="truncate type-caption text-muted-soft">
                    {row.hint}
                  </span>
                </span>
                <span className="text-ink tabular-nums">
                  {compact(row.tokens)}
                </span>
                <span className="text-right type-caption text-muted-ink tabular-nums">
                  {share(row.tokens, contextTokens)}
                </span>
              </div>
              {row.key === 'mcp' &&
                (breakdown?.mcpServers?.length ?? 0) > 1 && (
                  <ul className="mb-1 ml-[5px] flex list-none flex-col gap-0.5 border-hairline border-l p-0 pl-3.5">
                    {breakdown?.mcpServers?.map(server => (
                      <li
                        key={server.server}
                        className="grid grid-cols-[1fr_auto] items-center gap-2.5 px-1 type-caption text-muted-ink"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <McpLogo server={server.server} />
                          <span className="truncate">{server.server}</span>
                        </span>
                        <span className="tabular-nums">
                          {compact(server.tokens)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
            </li>
          ))}
        </ul>
      )}

      <div>
        <Button size="sm" variant="outline" onClick={onShowDetails}>
          View details
        </Button>
      </div>

      {level !== 'ok' && (
        <div className="flex flex-col items-start gap-2 border-hairline-soft border-t pt-3 type-caption text-body">
          <p>
            The agent may lose track of earlier details as the context fills up.
          </p>
          <Button size="sm" onClick={onNewChat}>
            <ComposeIcon size={13} />
            New chat
          </Button>
        </div>
      )}
    </ComposerTab>
  );
}

function share(tokens: number, total: number): string {
  if (total <= 0) return '';
  const pct = (tokens / total) * 100;

  return pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`;
}

function slices(
  contextTokens: number,
  breakdown: ContextBreakdown | null,
): {key: SliceKey; label: string; hint: string; tokens: number}[] {
  if (contextTokens <= 0) return [];
  const source = {
    skills: 0,
    mcp: 0,
    ...(breakdown ?? {
      system: 0,
      tools: 0,
      rules: 0,
      conversation: contextTokens,
    }),
  };

  return SLICES.flatMap(slice => {
    const tokens = source[slice.key] ?? 0;

    return tokens > 0 ? [{...slice, tokens}] : [];
  });
}

function Ring({
  ratio,
  level,
}: {
  ratio: number;
  level: keyof typeof LEVEL_COLOR;
}) {
  const size = 16;
  const stroke = 2;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={level === 'ok' ? 'text-accent-3' : LEVEL_COLOR[level]}
      aria-hidden
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        strokeWidth={stroke}
        className="stroke-hairline"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - ratio)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        className="stroke-current transition-[stroke-dashoffset] duration-400 ease-(--ease-out)"
      />
    </svg>
  );
}

function compact(n: number): string {
  if (n < 1000) return n.toLocaleString();
  if (n < 1_000_000) return `${scaled(n / 1000)}K`;

  return `${scaled(n / 1_000_000)}M`;
}

function scaled(n: number): string {
  const rounded = Math.round(n * 10) / 10;

  return Number.isInteger(rounded) || rounded >= 100
    ? String(Math.round(rounded))
    : rounded.toFixed(1);
}
