import {CALL_TOOL, FIND_TOOLS} from '@rokura/protocol';
import type {ThreadContext} from '@shared/types';
import {useMemo} from 'react';

import {McpLogo} from '@/features/mcp';
import {cn} from '@/lib/utils';

import {type Activity, type ToolUse, toolUses} from './context-model';
import {
  approx,
  Collapsible,
  json,
  Pill,
  Section,
  ToolDetails,
  where,
} from './parts';

const GROUPS = [
  {
    key: 'built-in',
    title: 'Built in',
    hint: 'Reading, editing and running commands in the workspace.',
  },
  {
    key: 'rokura',
    title: "Roku's",
    hint: "Subagents, skills, questions, previews and Roku's own setup.",
  },
  {
    key: 'catalog',
    title: 'Catalog',
    hint: `${FIND_TOOLS} looks deferred tools up; ${CALL_TOOL} runs them.`,
  },
] as const;

/**
 * Which tools the model had: the ones sent with every request, the deferred ones it could look up, and when it
 * looked them up and used them, up to the selected message.
 */
export function ToolsPanel({
  context,
  activity,
  turn,
  onSelectTurn,
}: {
  context: ThreadContext;
  activity: readonly Activity[];
  /** Index of the selected turn. */
  turn: number;
  onSelectTurn?: (turn: number) => void;
}) {
  const uses = useMemo(() => toolUses(activity, turn), [activity, turn]);
  const direct = useMemo(() => directCalls(context, turn), [context, turn]);
  const deferredCount = context.catalog.reduce(
    (n, ns) => n + ns.tools.length,
    0,
  );
  const used = [...uses.values()].filter(u => u.calls > 0).length;
  const loaded = [...uses.values()].filter(
    u => u.lookedUp || u.calls > 0,
  ).length;
  const events = activity.filter(
    a => a.kind === 'lookup' || a.kind === 'call' || a.kind === 'skill',
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Sent with every request" value={context.tools.length} />
        <Stat
          label={`Deferred, in ${context.catalog.length} ${context.catalog.length === 1 ? 'namespace' : 'namespaces'}`}
          value={deferredCount}
        />
        <Stat
          label="Deferred loaded · used, up to here"
          value={`${loaded} · ${used}`}
        />
      </div>

      <Section
        title="Sent with every request"
        hint="Always in the request, the same for every thread, so they stay in the prompt cache."
      >
        <div className="flex flex-col gap-2">
          {GROUPS.map(g => {
            const tools = context.tools.filter(t => t.group === g.key);
            if (tools.length === 0) return null;
            return (
              <Collapsible
                key={g.key}
                open={g.key !== 'built-in'}
                title={g.title}
                meta={`${tools.length} · ${approx(json(tools).length)}`}
              >
                <p className="mt-0 mb-1.5 type-caption text-muted-ink">
                  {g.hint}
                </p>
                {tools.map(t => (
                  <ToolDetails
                    key={t.name}
                    tool={t}
                    badge={
                      direct.get(t.name) ? (
                        <Pill tone="green">called ×{direct.get(t.name)}</Pill>
                      ) : undefined
                    }
                  />
                ))}
              </Collapsible>
            );
          })}
        </div>
      </Section>

      <Section
        title="Deferred"
        hint="Listed by name in the context's tool catalog. A tool's schema enters the conversation only when the model looks it up."
      >
        {context.catalog.length === 0 ? (
          <p className="m-0 type-small text-muted-ink">
            No deferred tools in this thread.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {context.catalog.map(ns => {
              const ofNs = ns.tools.map(t => ({
                tool: t,
                use: uses.get(`${ns.name}/${t.name}`),
              }));
              const nsUsed = ofNs.filter(x => x.use?.calls).length;
              const nsLoaded = ofNs.filter(
                x => x.use?.lookedUp || x.use?.calls,
              ).length;
              // Tools used or looked up first, so they're easy to find in a namespace of eighty.
              const sorted = [...ofNs].sort(
                (a, b) => rankOf(b.use) - rankOf(a.use),
              );
              const mcp = ns.summary?.startsWith('MCP server');
              return (
                <Collapsible
                  key={ns.name}
                  title={
                    <span className="inline-flex items-center gap-1.5">
                      {mcp && <McpLogo server={ns.name} />}
                      {ns.name}
                    </span>
                  }
                  badge={
                    <span className="flex min-w-0 items-center gap-1.5">
                      {nsUsed > 0 && <Pill tone="green">{nsUsed} used</Pill>}
                      {nsLoaded > nsUsed && (
                        <Pill tone="blue">{nsLoaded - nsUsed} loaded</Pill>
                      )}
                      <span className="min-w-0 truncate type-caption text-muted-ink">
                        {ns.summary?.replace(/^MCP server:?\s*/, '') ||
                          (mcp ? 'MCP server' : '')}
                      </span>
                    </span>
                  }
                  meta={`${ns.tools.length} tools`}
                >
                  {ns.instructions && (
                    <div className="mb-2">
                      <Collapsible
                        title="Instructions"
                        meta={`${approx(ns.instructions.length)} · given with the first lookup`}
                      >
                        <p className="m-0 type-caption whitespace-pre-wrap text-body">
                          {ns.instructions}
                        </p>
                      </Collapsible>
                    </div>
                  )}
                  {sorted.map(({tool, use}) => (
                    <ToolDetails
                      key={tool.name}
                      tool={tool}
                      badge={<UseBadge use={use} />}
                    />
                  ))}
                </Collapsible>
              );
            })}
          </div>
        )}
      </Section>

      <Section
        title="When tools were loaded and used"
        hint="Every catalog lookup, deferred call and skill loaded in this thread. Later messages are dimmed."
      >
        {events.length === 0 ? (
          <p className="m-0 type-small text-muted-ink">
            The model hasn't looked up or loaded anything yet.
          </p>
        ) : (
          <ol className="m-0 flex list-none flex-col p-0">
            {events.map((a, i) => (
              <li
                // oxlint-disable-next-line react/no-array-index-key -- activity never reorders
                key={i}
                className={cn(
                  'flex items-baseline gap-3 border-hairline-soft border-b py-1.5 last:border-b-0',
                  a.turn > turn && 'opacity-45',
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectTurn?.(a.turn)}
                  className={cn(
                    'w-36 shrink-0 cursor-pointer text-left type-caption tabular-nums hover:text-ink',
                    a.turn === turn ? 'font-medium text-ink' : 'text-muted-ink',
                  )}
                >
                  {where(a)}
                </button>
                <ActivityLine activity={a} />
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

function Stat({label, value}: {label: string; value: number | string}) {
  return (
    <div className="flex flex-col gap-0.5 rounded-[12px] border border-hairline bg-surface px-4 py-3">
      <span className="type-caption text-muted-ink">{label}</span>
      <span className="type-body-strong text-ink tabular-nums">{value}</span>
    </div>
  );
}

const rankOf = (u: ToolUse | undefined) =>
  u ? u.calls * 10 + (u.lookedUp ? 1 : 0) : 0;

function UseBadge({use}: {use: ToolUse | undefined}) {
  if (!use) return null;
  if (use.calls > 0) {
    return (
      <>
        {use.failed > 0 && <Pill tone="amber">{use.failed} failed</Pill>}
        <Pill tone="green">
          called ×{use.calls} · first in {where(use.firstCall!).toLowerCase()}
        </Pill>
      </>
    );
  }
  if (use.lookedUp)
    return (
      <Pill tone="blue">loaded in {where(use.lookedUp).toLowerCase()}</Pill>
    );
  return null;
}

function ActivityLine({activity: a}: {activity: Activity}) {
  switch (a.kind) {
    case 'lookup': {
      const full = a.found.filter(f => f.full);
      const asked = a.tools.length
        ? a.tools.join(', ')
        : a.query
          ? `"${a.query}"`
          : a.pattern !== undefined
            ? `/${a.pattern}/`
            : 'all tools';
      return (
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 type-small text-body">
          <span className="text-ink">Looked up</span>
          {a.namespace && (
            <span className="font-mono text-[12px]">{a.namespace}:</span>
          )}
          <span className="font-mono text-[12px]">{asked}</span>
          {a.ok === false ? (
            <Pill tone="amber">failed</Pill>
          ) : full.length > 0 ? (
            <span className="type-caption text-muted-ink">
              → loaded{' '}
              {full
                .map(f => (a.namespace ? f.tool : `${f.namespace}/${f.tool}`))
                .join(', ')}
            </span>
          ) : a.found.length > 0 ? (
            <span className="type-caption text-muted-ink">
              → listed {a.found.length} tools
            </span>
          ) : null}
        </span>
      );
    }
    case 'call':
      return (
        <span className="flex min-w-0 items-baseline gap-1.5 type-small text-body">
          <span className="text-ink">Called</span>
          <span className="font-mono text-[12px]">
            {a.namespace} › {a.tool}
          </span>
          {a.ok === false && <Pill tone="amber">failed</Pill>}
        </span>
      );
    case 'skill':
      return (
        <span className="flex min-w-0 items-baseline gap-1.5 type-small text-body">
          <span className="text-ink">Loaded skill</span>
          <span className="font-mono text-[12px]">{a.name}</span>
        </span>
      );
    default:
      return null;
  }
}

/** How often each tool sent with every request was called, up to and including `turn`. */
function directCalls(
  context: ThreadContext,
  turn: number,
): Map<string, number> {
  const counts = new Map<string, number>();
  let turns = -1;
  for (const m of context.messages) {
    if (
      m.role === 'user' &&
      !(m.providerOptions as {rokura?: {steered?: boolean}} | undefined)?.rokura
        ?.steered
    ) {
      turns++;
      if (turns > turn) break;
    }
    if (m.role !== 'assistant' || typeof m.content === 'string') continue;
    for (const p of m.content) {
      if (p.type === 'tool-call')
        counts.set(
          String(p.toolName),
          (counts.get(String(p.toolName)) ?? 0) + 1,
        );
    }
  }
  return counts;
}
