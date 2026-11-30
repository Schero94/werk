import type {Bot} from '@n8n-loop/protocol/host-api/bots';
import type {Workspace} from '@n8n-loop/protocol/host-api/types';
import {CpuIcon, LayersIcon, XIcon} from 'lucide-react';
import {type ReactNode, useMemo, useState} from 'react';

import {ChipSelect} from '@/components/chip-select';
import {Mascot} from '@/components/mascot';
import {Page, PageHeader, PageTitle} from '@/components/page';
import {Pager} from '@/components/pager';
import {usePage} from '@/components/use-page';
import {BotFace} from '@/features/bots/bot-face';
import {ProjectGlyph} from '@/features/projects';
import {SidebarNav, SidebarSection} from '@/features/sidebar/sidebar-parts';
import {usd, usdCents} from '@/lib/cost';
import {cn} from '@/lib/utils';

import {
  breakdown,
  dailyTotals,
  dayLabel,
  lastDays,
  type PricedEntry,
} from './aggregate';
import {KINDS, kindInfo, kindOf, type UsageKind} from './kinds';
import {SpendChart} from './spend-chart';

/** The threads row for calls no thread made: dreaming, and memory reviewing threads. */
const NO_THREAD = '';

const RANGES = ['7', '30', '90'] as const;
type Range = (typeof RANGES)[number];

/** Where the page looks: everything, or one bot, project or model. A kind narrows any of them to one kind of call. */
type Scope = {kind: 'all'} | {kind: 'bot' | 'project' | 'model'; id: string};

interface UsageProps {
  entries: PricedEntry[] | null;
  error: string | null;
  workspace: Workspace;
  bots: readonly Bot[];
  onOpenThread: (threadId: string) => void;
}

/**
 * What n8n Loop's model calls cost, explored by scope: everything, each kind of call (the agent's turns, subagents,
 * reviews, titles, memory's), each project and each model on the left; the picked scope's daily spend, its split by
 * kind and its threads on the right.
 */
export function UsagePage({entries, error, ...props}: UsageProps) {
  if (error || !entries || entries.length === 0) {
    return (
      <Page wide>
        <PageHeader>
          <PageTitle>Usage</PageTitle>
        </PageHeader>
        {error ? (
          <p className="type-small text-error-ink">{error}</p>
        ) : !entries ? (
          <p className="type-small text-muted-ink">Loading…</p>
        ) : (
          <NoUsage />
        )}
      </Page>
    );
  }

  return <Explorer entries={entries} {...props} />;
}

function Explorer({
  entries,
  workspace,
  bots,
  onOpenThread,
}: Omit<UsageProps, 'entries' | 'error'> & {entries: PricedEntry[]}) {
  const [range, setRange] = useState<Range>('30');
  const [scope, setScope] = useState<Scope>({kind: 'all'});
  const [kind, setKind] = useState<UsageKind | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const days = useMemo(() => lastDays(Number(range)), [range]);
  const span = useMemo(
    () => new Set(selected ? [selected] : days),
    [selected, days],
  );

  const lookup = useMemo(() => {
    const byId = new Map(bots.map(b => [b.id, b]));
    const projects = new Map(workspace.projects.map(p => [p.id, p]));
    const threads = new Map(workspace.threads.map(t => [t.id, t]));
    // Each thread's main model: the one its own turns ran on.
    const models = new Map<string, string>();
    for (const e of entries)
      if (e.feature === 'agent' && e.threadId && e.modelName)
        models.set(e.threadId, e.modelName);

    return {
      bot: (id: string) => byId.get(id),
      project: (id: string) => projects.get(id),
      // A deleted thread's spend stays in the ledger, under its old id.
      names: {
        bot: (id: string) => byId.get(id)?.name ?? 'Deleted bot',
        project: (id: string) => projects.get(id)?.name ?? 'Deleted workspace',
        thread: (id: string) => {
          if (id === NO_THREAD) return 'Memory upkeep';
          const t = threads.get(id);

          return t ? (t.title ?? 'Untitled thread') : 'Deleted thread';
        },
      },
      model: (threadId: string) => models.get(threadId),
    };
  }, [entries, workspace, bots]);

  const scoped = useMemo(
    () =>
      scope.kind === 'all'
        ? entries
        : entries.filter(e =>
            scope.kind === 'bot'
              ? e.botId === scope.id
              : scope.kind === 'project'
                ? e.projectId === scope.id && !e.botId
                : e.modelName === scope.id,
          ),
    [entries, scope],
  );

  const picked = useMemo(
    () => (kind ? scoped.filter(e => kindOf(e.feature) === kind) : scoped),
    [scoped, kind],
  );

  // Everything, for the nav's figures; the scope, for the split by kind; the scope and kind, for the rest.
  const all = useMemo(
    () => breakdown(entries, span, lookup.names),
    [entries, span, lookup],
  );

  const here = useMemo(
    () => breakdown(scoped, span, lookup.names),
    [scoped, span, lookup],
  );

  const b = useMemo(
    () => breakdown(picked, span, lookup.names),
    [picked, span, lookup],
  );

  const totals = useMemo(() => dailyTotals(picked, days), [picked, days]);
  const {visible, pager, reset} = usePage(b.threads, 8);

  const go = (s: Scope, k: UsageKind | null) => {
    setScope(s);
    setKind(k);
    setSelected(null);
    reset();

    if (window.matchMedia('(max-width: 767px)').matches) {
      document
        .querySelector('[data-usage-top]')
        ?.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  };

  const k = kind ? kindInfo(kind) : null;
  const scopeTitle =
    scope.kind === 'all'
      ? 'Everything'
      : scope.kind === 'bot'
        ? lookup.names.bot(scope.id)
        : scope.kind === 'project'
          ? lookup.names.project(scope.id)
          : scope.id;

  const botFace = (id: string, size: number) => {
    const bot = lookup.bot(id);

    return (
      <BotFace
        face={bot?.face}
        shape={bot?.shape}
        size={size}
        seed={id}
        className="shrink-0"
      />
    );
  };

  const nav = (
    key: string,
    active: boolean,
    onClick: () => void,
    icon: ReactNode,
    label: string,
    cost: number,
    title?: string,
  ) => (
    <SidebarNav
      key={key}
      active={active}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      title={title}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 type-caption font-normal text-muted-soft tabular-nums">
        {usdCents(cost)}
      </span>
    </SidebarNav>
  );

  const kindRows = (group: 'work' | 'memory') =>
    KINDS.filter(
      // Other only shows once something lands there.
      x => x.group === group && (x.id !== 'other' || all.kinds.has(x.id)),
    ).map(x =>
      nav(
        x.id,
        scope.kind === 'all' && kind === x.id,
        () => go({kind: 'all'}, x.id),
        <x.icon size={14} />,
        x.label,
        all.kinds.get(x.id)?.cost ?? 0,
        x.about,
      ),
    );

  const notes = [
    b.unpricedCalls > 0 &&
      `${plural(b.unpricedCalls, 'call')} ran on models without a price and aren't counted. You can give a custom model one by editing it in Settings → Models.`,
    b.unreportedCalls > 0 &&
      `${b.unreportedCalls} ${b.unreportedCalls === 1 ? 'call was' : 'calls were'} stopped or failed before the provider said what ${b.unreportedCalls === 1 ? 'it' : 'they'} used, so ${b.unreportedCalls === 1 ? "it isn't" : "they aren't"} priced.`,
    b.estimated &&
      'Some tokens have no listed price (cache tokens on some models, hour-long cache writes), so they’re counted at the nearest rate and the total is a lower bound.',
    b.approximate &&
      'Calls from before n8n Loop recorded each one are priced at their thread’s model now, and may be dated by their thread.',
  ].filter(Boolean) as string[];

  const DreamIcon = kindInfo('dreaming').icon;

  return (
    <div
      data-usage-top
      className="mx-auto flex h-full max-w-[1040px] animate-[rise-in_300ms_var(--ease-out)] gap-8 px-6 pt-[5vh] pb-8 max-md:h-auto max-md:flex-col max-md:gap-6 max-md:px-4 max-md:pt-4 max-md:pb-6"
    >
      <aside className="flex w-[232px] shrink-0 flex-col overflow-y-auto max-md:order-2 max-md:w-full max-md:overflow-visible max-md:border-t max-md:border-hairline max-md:pt-5">
        <SidebarSection className="mt-0">Usage</SidebarSection>
        {nav(
          'all',
          scope.kind === 'all' && kind === null,
          () => go({kind: 'all'}, null),
          <LayersIcon size={14} />,
          'Everything',
          all.total,
        )}
        <SidebarSection className="mt-5">Work</SidebarSection>
        <div className="flex flex-col gap-0.5">{kindRows('work')}</div>
        <SidebarSection className="mt-5">Memory</SidebarSection>
        <div className="flex flex-col gap-0.5">{kindRows('memory')}</div>
        {all.bots.length > 0 && (
          <>
            <SidebarSection className="mt-5">Bots</SidebarSection>
            <div className="flex flex-col gap-0.5">
              {all.bots.map(p =>
                nav(
                  p.id,
                  scope.kind === 'bot' && scope.id === p.id,
                  () => go({kind: 'bot', id: p.id}, null),
                  botFace(p.id, 14),
                  p.label,
                  p.cost,
                ),
              )}
            </div>
          </>
        )}
        {all.projects.length > 0 && (
          <>
            <SidebarSection className="mt-5">Workspaces</SidebarSection>
            <div className="flex flex-col gap-0.5">
              {all.projects.map(p =>
                nav(
                  p.id,
                  scope.kind === 'project' && scope.id === p.id,
                  () => go({kind: 'project', id: p.id}, null),
                  <ProjectGlyph icon={lookup.project(p.id)?.icon} size={14} />,
                  p.label,
                  p.cost,
                ),
              )}
            </div>
          </>
        )}
        {all.models.length > 0 && (
          <>
            <SidebarSection className="mt-5">Models</SidebarSection>
            <div className="flex flex-col gap-0.5">
              {all.models.map(p =>
                nav(
                  p.id,
                  scope.kind === 'model' && scope.id === p.id,
                  () => go({kind: 'model', id: p.id}, null),
                  <CpuIcon size={14} />,
                  p.label,
                  p.cost,
                ),
              )}
            </div>
          </>
        )}
      </aside>

      <main className="flex min-w-0 flex-1 flex-col gap-6 max-md:order-1">
        <header className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-center gap-2 type-small text-muted-ink">
              {scope.kind === 'project' && (
                <ProjectGlyph icon={lookup.project(scope.id)?.icon} size={13} />
              )}
              {scope.kind === 'bot' && botFace(scope.id, 13)}
              {scope.kind === 'all' && k ? (
                <>
                  <k.icon size={13} />
                  {k.label}
                </>
              ) : (
                scopeTitle
              )}
              {scope.kind !== 'all' && k && (
                <KindChip label={k.label} onClear={() => setKind(null)} />
              )}
            </span>
            <span
              className="type-display text-ink tabular-nums [--text-display-size:30px]"
              title={usd(b.total)}
            >
              {b.estimated ? '~' : ''}
              {usdCents(b.total)}
            </span>
            <span className="type-caption text-muted-ink">
              {selected ? (
                <>
                  {dayLabel(selected)}{' '}
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="cursor-pointer underline-offset-2 hover:text-ink hover:underline"
                  >
                    (show all days)
                  </button>
                </>
              ) : (
                `in the last ${range} days`
              )}
              {' · '}
              {(scope.kind !== 'all' || k) &&
                `${percent(b.total, all.total)} of all spend · `}
              {plural(b.calls, 'call')}
              {k && scope.kind === 'all' && ` · ${k.about.toLowerCase()}`}
            </span>
          </div>
          <ChipSelect
            align="end"
            label={`Last ${range} days`}
            value={range}
            onValueChange={v => {
              setRange(v as Range);
              if (selected && !lastDays(Number(v)).includes(selected))
                setSelected(null);
            }}
            options={RANGES.map(r => ({value: r, label: `Last ${r} days`}))}
          />
        </header>

        <SpendChart
          totals={totals}
          selected={selected}
          onSelect={setSelected}
        />

        {/* The scope split by kind; picking one narrows the page to it. Hidden once a kind is the whole scope. */}
        {!(scope.kind === 'all' && kind) && here.total > 0 && (
          <KindSplit
            costs={here.kinds}
            total={here.total}
            picked={kind}
            onPick={id => {
              setKind(kind === id ? null : id);
              reset();
            }}
          />
        )}

        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between pb-1">
            <h2 className="type-small font-semibold text-ink">
              Threads{' '}
              <span className="font-normal text-muted-ink tabular-nums">
                {b.threads.length}
              </span>
            </h2>
            <Pager {...pager} />
          </div>
          {b.calls === 0 ? (
            <p className="type-small text-muted-ink">
              No model calls here {selected ? 'on this day' : 'in this range'}.
            </p>
          ) : (
            <div className="-mx-2 flex flex-col">
              {visible.map(t => {
                const p = lookup.project(t.projectId);
                const share = b.total > 0 ? t.cost / b.total : 0;
                const dreaming = t.id === NO_THREAD;
                const detail = dreaming
                  ? 'every workspace'
                  : scope.kind === 'model'
                    ? t.botId
                      ? lookup.names.bot(t.botId)
                      : p?.name
                    : lookup.model(t.id);

                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={dreaming}
                    title={`${t.label}: ${plural(t.calls, 'model call')}${dreaming ? '' : '. Open the thread.'}`}
                    onClick={() => onOpenThread(t.id)}
                    className="group relative flex h-9 cursor-pointer items-center gap-2.5 overflow-hidden rounded-(--radius-sm) px-2 text-left transition-colors duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    {/* Its share of the scope, as a hairline under the row. */}
                    <span
                      className="absolute bottom-0 left-2 h-[2px] rounded-full bg-accent-3/50"
                      style={{width: `calc((100% - 16px) * ${share})`}}
                    />
                    <span className="relative flex min-w-0 flex-1 items-center gap-2.5">
                      {scope.kind !== 'project' &&
                        scope.kind !== 'bot' &&
                        (dreaming ? (
                          <DreamIcon size={14} className="shrink-0" />
                        ) : t.botId ? (
                          botFace(t.botId, 14)
                        ) : (
                          <ProjectGlyph icon={p?.icon} size={14} />
                        ))}
                      <span className="truncate type-small text-body-strong">
                        {t.label}
                      </span>
                      {detail && (
                        <span className="shrink-0 type-caption text-muted-soft">
                          {detail}
                        </span>
                      )}
                    </span>
                    <span className="relative w-10 text-right type-caption text-muted-soft tabular-nums">
                      {percent(t.cost, b.total)}
                    </span>
                    <span
                      className="relative w-20 text-right type-small text-ink tabular-nums"
                      title={usd(t.cost)}
                    >
                      {usdCents(t.cost)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {notes.length > 0 && (
          <ul className="flex flex-col gap-0.5 border-hairline-soft border-t pt-3 type-caption text-muted-soft">
            {notes.map(n => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

/** One bar split by kind, with a legend whose items narrow the page to that kind. */
function KindSplit({
  costs,
  total,
  picked,
  onPick,
}: {
  costs: ReadonlyMap<UsageKind, {cost: number}>;
  total: number;
  picked: UsageKind | null;
  onPick: (k: UsageKind) => void;
}) {
  const cost = (id: UsageKind) => costs.get(id)?.cost ?? 0;
  const kinds = KINDS.filter(x => cost(x.id) > 0).sort(
    (a, b) => cost(b.id) - cost(a.id),
  );

  return (
    <section className="flex flex-col gap-2.5">
      <div
        className="flex h-1.5 gap-0.5 overflow-hidden rounded-full"
        aria-hidden
      >
        {kinds.map(x => (
          <span
            key={x.id}
            className={cn(
              'h-full min-w-[3px] transition-opacity',
              x.color,
              picked && picked !== x.id && 'opacity-25',
            )}
            style={{flexGrow: cost(x.id) / total}}
          />
        ))}
      </div>
      <div className="-mx-1.5 flex flex-wrap gap-x-1 gap-y-0.5">
        {kinds.map(x => (
          <button
            key={x.id}
            type="button"
            title={x.about}
            aria-pressed={picked === x.id}
            onClick={() => onPick(x.id)}
            className={cn(
              'flex h-6 cursor-pointer items-center gap-1.5 rounded-(--radius-sm) px-1.5 type-caption text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink',
              picked === x.id && 'bg-floor-hover text-ink',
              picked && picked !== x.id && 'opacity-60',
            )}
          >
            <span className={cn('size-1.5 rounded-full', x.color)} />
            {x.label}
            <span className="text-ink tabular-nums">
              {usdCents(cost(x.id))}
            </span>
            <span className="text-muted-soft tabular-nums">
              {percent(cost(x.id), total)}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function KindChip({label, onClear}: {label: string; onClear: () => void}) {
  return (
    <span className="flex h-5 items-center gap-1 rounded-full bg-floor-hover pr-1 pl-2 type-caption text-ink">
      {label}
      <button
        type="button"
        aria-label="Show every kind"
        onClick={onClear}
        className="flex size-3.5 cursor-pointer items-center justify-center rounded-full text-muted-ink hover:text-ink"
      >
        <XIcon size={10} />
      </button>
    </span>
  );
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
}

/** Whole percent of `total`, or "<1%" for a sliver that would otherwise read as nothing. */
function percent(part: number, total: number): string {
  if (total <= 0) return '0%';
  const p = (part / total) * 100;

  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

function NoUsage() {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <Mascot size={56} />
      <p className="type-body-strong text-ink">Nothing spent yet</p>
      <p className="max-w-[340px] type-small text-muted-ink">
        Once the agent answers a message, what it cost shows up here, day by
        day.
      </p>
    </div>
  );
}
