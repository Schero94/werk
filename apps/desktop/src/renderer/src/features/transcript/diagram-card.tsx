import { cn } from "cn";
import { Maximize2Icon, PauseIcon, PlayIcon, WorkflowIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { type Diagram, parseDiagram } from "../../../../shared/diagram";
import type { ToolItem } from "./group-items";

/** Lane colors, from the theme's accents, so diagrams follow the user's design system. */
const ACCENTS = ["var(--color-accent-1)", "var(--color-accent-2)", "var(--color-accent-3)", "var(--color-accent-4)"];
const accent = (i: number) => ACCENTS[i % ACCENTS.length]!;

type Tab = "map" | "flow" | "findings" | "lists";

/** A diagram the agent drew: a map of groups and nodes, a stepped flow, findings and inventories. */
export function DiagramCard({ call }: { call: ToolItem }) {
  const diagram = parseDiagram(call.input);
  const [open, setOpen] = useState(false);
  if (!diagram) return null;
  return (
    <div className="overflow-hidden rounded-[14px] border border-hairline-soft bg-surface">
      <DiagramBody diagram={diagram} onExpand={() => setOpen(true)} compact />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="h-[calc(100dvh-4rem)] w-[calc(100vw-4rem)] max-w-none p-0 sm:max-w-none">
          <DialogTitle className="sr-only">{diagram.title}</DialogTitle>
          <DiagramBody diagram={diagram} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DiagramBody({ diagram, compact, onExpand }: { diagram: Diagram; compact?: boolean; onExpand?: () => void }) {
  const tabs: { id: Tab; label: string }[] = [
    { id: "map", label: "Map" },
    ...(diagram.steps?.length ? [{ id: "flow" as const, label: "Flow" }] : []),
    ...(diagram.findings?.length ? [{ id: "findings" as const, label: `Findings · ${diagram.findings.length}` }] : []),
    ...(diagram.lists?.length ? [{ id: "lists" as const, label: "Inventory" }] : []),
  ];
  const [tab, setTab] = useState<Tab>("map");
  return (
    <div className={cn("flex min-h-0 flex-col", !compact && "h-full")}>
      <div className="flex items-start gap-3 border-b border-hairline-soft px-4 py-3">
        <WorkflowIcon size={15} className="mt-0.5 shrink-0 text-muted-ink" />
        <div className="min-w-0 flex-1">
          <div className="type-small font-medium text-ink">{diagram.title}</div>
          {diagram.summary && <div className="type-caption text-muted-ink">{diagram.summary}</div>}
        </div>
        {tabs.length > 1 && (
          <div className="flex shrink-0 rounded-[8px] bg-surface-card p-0.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "rounded-[6px] px-2 py-0.5 type-caption transition-colors",
                  tab === t.id ? "bg-surface text-ink shadow-sm" : "text-muted-ink hover:text-ink",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        {onExpand && (
          <button
            type="button"
            aria-label="Open full size"
            onClick={onExpand}
            className="shrink-0 rounded-[6px] p-1 text-muted-ink hover:bg-surface-card hover:text-ink"
          >
            <Maximize2Icon size={14} />
          </button>
        )}
      </div>
      <div className={cn("min-h-0 overflow-auto p-4", compact ? "max-h-[560px]" : "flex-1")}>
        {tab === "map" && <MapView diagram={diagram} compact={compact} />}
        {tab === "flow" && <FlowView diagram={diagram} />}
        {tab === "findings" && <Findings diagram={diagram} />}
        {tab === "lists" && <Lists diagram={diagram} />}
      </div>
    </div>
  );
}

type Line = { d: string; label?: string; issue?: boolean; x: number; y: number };

function MapView({ diagram, compact }: { diagram: Diagram; compact?: boolean }) {
  const edges = diagram.edges ?? [];
  const nodes = diagram.groups.flatMap((g) => g.nodes.map((n) => ({ ...n, group: g.name })));
  const [sel, setSel] = useState<string | null>(null);
  const [issues, setIssues] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [lines, setLines] = useState<Line[]>([]);

  const active = issues ? edges.filter((e) => e.issue) : sel ? edges.filter((e) => e.from === sel || e.to === sel) : [];
  const lit = new Set(active.flatMap((e) => [e.from, e.to]));
  const dim = issues || sel !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: redrawn when the selection changes or the box resizes.
  useLayoutEffect(() => {
    const measure = () => {
      const root = box.current?.getBoundingClientRect();
      if (!root) return;
      setLines(
        active.flatMap((e) => {
          const a = refs.current[e.from]?.getBoundingClientRect();
          const b = refs.current[e.to]?.getBoundingClientRect();
          if (!a || !b) return [];
          const ax = a.left + a.width / 2 - root.left;
          const bx = b.left + b.width / 2 - root.left;
          const down = b.top > a.bottom;
          const up = b.bottom < a.top;
          const ay = (down ? a.bottom : a.top) - root.top;
          const by = (up ? b.bottom : b.top) - root.top;
          const bend = down || up ? Math.abs(by - ay) / 2 : 36;
          const d =
            down || up
              ? `M${ax},${ay} C${ax},${ay + (down ? bend : -bend)} ${bx},${by + (down ? -bend : bend)} ${bx},${by}`
              : `M${ax},${ay} C${ax},${ay - bend} ${bx},${by - bend} ${bx},${by}`;
          return [
            { d, label: e.label, issue: e.issue, x: (ax + bx) / 2, y: down || up ? (ay + by) / 2 : ay - bend * 0.75 },
          ];
        }),
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [sel, issues]);

  const selected = nodes.find((n) => n.id === sel);
  const name = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;

  return (
    <div className={cn("flex gap-4", compact && "flex-col")}>
      <div ref={box} className="relative min-w-0 flex-1">
        <div className="mb-2 flex items-center gap-3 type-caption text-muted-ink">
          <span>{edges.length ? "Select a node to see its connections." : ""}</span>
          {edges.some((e) => e.issue) && (
            <label className="ml-auto flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={issues}
                onChange={(e) => {
                  setSel(null);
                  setIssues(e.target.checked);
                }}
              />
              Show problem edges
            </label>
          )}
        </div>
        <div className="flex flex-col gap-4">
          {diagram.groups.map((g, gi) => (
            <section
              key={g.id}
              className="rounded-[10px] border border-hairline-soft bg-surface-card/60 p-2.5"
              style={{ borderLeft: `3px solid ${accent(gi)}` }}
            >
              <div className="mb-2 flex items-baseline gap-2">
                <h4 className="type-small font-medium text-ink">{g.name}</h4>
                {g.note && <span className="truncate type-caption text-muted-ink">{g.note}</span>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {g.nodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    ref={(el) => {
                      refs.current[n.id] = el;
                    }}
                    onClick={() => {
                      setIssues(false);
                      setSel(n.id === sel ? null : n.id);
                    }}
                    className={cn(
                      "relative z-10 rounded-[8px] border px-2 py-1 text-left type-caption transition",
                      n.id === sel
                        ? "border-selected bg-selected text-on-selected"
                        : lit.has(n.id)
                          ? "border-hairline-strong bg-surface text-ink"
                          : cn(
                              "border-hairline-soft bg-surface text-ink hover:border-hairline-strong",
                              dim && "opacity-45",
                            ),
                    )}
                  >
                    <div className="font-medium">{n.name}</div>
                    {n.size && <div className="tabular-nums opacity-70">{n.size}</div>}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
        <svg
          className="pointer-events-none absolute inset-0 z-20 overflow-visible"
          width="100%"
          height="100%"
          aria-hidden="true"
        >
          <defs>
            {(["ok", "issue"] as const).map((k) => (
              <marker
                key={k}
                id={`dg-${k}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M0,0 L10,5 L0,10 z" fill={k === "issue" ? "var(--color-danger)" : "var(--color-ink)"} />
              </marker>
            ))}
          </defs>
          {lines.map((l) => (
            <g key={`${l.d}${l.label}`}>
              <path
                d={l.d}
                fill="none"
                stroke={l.issue ? "var(--color-danger)" : "var(--color-ink)"}
                strokeOpacity={0.65}
                strokeWidth={1.4}
                strokeDasharray={l.issue ? "5 4" : undefined}
                markerEnd={`url(#dg-${l.issue ? "issue" : "ok"})`}
              />
              {l.label && (
                <text
                  x={l.x}
                  y={l.y}
                  textAnchor="middle"
                  fontSize={10.5}
                  paintOrder="stroke"
                  stroke="var(--color-surface)"
                  strokeWidth={4}
                  fill={l.issue ? "var(--color-danger)" : "var(--color-ink)"}
                >
                  {l.label}
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>
      {selected && (
        <aside
          className={cn(
            "shrink-0 rounded-[10px] border border-hairline-soft bg-surface-card p-3 type-caption",
            !compact && "w-72",
          )}
        >
          <div className="text-muted-ink">{selected.group}</div>
          <div className="type-small font-medium text-ink">{selected.name}</div>
          {selected.path && <code className="break-all text-muted-ink">{selected.path}</code>}
          {selected.note && <p className="mt-1.5 text-body">{selected.note}</p>}
          {(["from", "to"] as const).map((end) => {
            const es = edges.filter((e) => e[end] === selected.id);
            if (!es.length) return null;
            return (
              <div key={end} className="mt-2.5">
                <div className="mb-1 font-medium text-ink">{end === "from" ? "Depends on" : "Used by"}</div>
                <ul className="space-y-0.5">
                  {es.map((e) => (
                    <li
                      key={`${e.from}-${e.to}-${e.label}`}
                      className={cn("flex justify-between gap-2", e.issue && "text-error-ink")}
                    >
                      <span className="font-medium">{name(end === "from" ? e.to : e.from)}</span>
                      <span className="truncate text-muted-ink">{e.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </aside>
      )}
    </div>
  );
}

function FlowView({ diagram }: { diagram: Diagram }) {
  const steps = diagram.steps ?? [];
  const lanes = diagram.groups.filter((g) => steps.some((s) => s.group === g.id));
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => (step < steps.length - 1 ? setStep(step + 1) : setPlaying(false)), 1100);
    return () => clearTimeout(t);
  }, [playing, step, steps.length]);
  const s = steps[step];
  if (!s) return null;
  const btn = "rounded-[6px] border border-hairline-soft px-2 py-0.5 type-caption text-ink hover:bg-surface-card";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className={cn(btn, "flex items-center gap-1")}
          onClick={() => {
            if (step === steps.length - 1) setStep(0);
            setPlaying(!playing);
          }}
        >
          {playing ? <PauseIcon size={11} /> : <PlayIcon size={11} />} {playing ? "Pause" : "Play"}
        </button>
        <button type="button" className={btn} onClick={() => setStep(Math.max(0, step - 1))}>
          ←
        </button>
        <button type="button" className={btn} onClick={() => setStep(Math.min(steps.length - 1, step + 1))}>
          →
        </button>
        <span className="type-caption text-muted-ink">
          Step {step + 1} of {steps.length}
        </span>
      </div>
      <div className="rounded-[10px] border border-hairline-soft bg-surface-card p-3">
        <div className="type-small font-medium text-ink">
          {step + 1}. {s.title}
        </div>
        {s.where && <code className="type-caption text-muted-ink">{s.where}</code>}
        {s.detail && <p className="mt-1 type-caption text-body">{s.detail}</p>}
      </div>
      <div
        className="grid overflow-x-auto rounded-[10px] border border-hairline-soft"
        style={{ gridTemplateColumns: `repeat(${lanes.length}, minmax(130px, 1fr))` }}
      >
        {lanes.map((l) => (
          <div
            key={l.id}
            className="border-r border-b border-hairline-soft bg-surface-card px-2.5 py-1.5 type-caption font-medium text-ink last:border-r-0"
            style={{ boxShadow: `inset 0 3px 0 ${accent(diagram.groups.indexOf(l))}` }}
          >
            {l.name}
          </div>
        ))}
        {steps.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: steps are a fixed sequence and may repeat a title.
          <div key={i} className="contents">
            {lanes.map((l) => (
              <div key={l.id} className="border-r border-hairline-soft px-1.5 py-0.5 last:border-r-0">
                {t.group === l.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setStep(i);
                    }}
                    className={cn(
                      "w-full rounded-[6px] border px-2 py-1 text-left type-caption transition",
                      i === step
                        ? "border-selected bg-selected text-on-selected"
                        : i < step
                          ? "border-hairline-soft bg-surface-card text-ink"
                          : "border-dashed border-hairline-soft text-muted-ink",
                    )}
                  >
                    <span className="mr-1 tabular-nums opacity-60">{i + 1}.</span>
                    {t.title}
                    {t.emits && <div className="font-mono text-[10px] opacity-70">emits {t.emits}</div>}
                  </button>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Findings({ diagram }: { diagram: Diagram }) {
  return (
    <div className="flex flex-col gap-2.5">
      {diagram.findings?.map((f) => (
        <div key={f.title} className="rounded-[10px] border border-hairline-soft p-3">
          <div className="type-small font-medium text-ink">{f.title}</div>
          {f.where && <code className="type-caption text-muted-ink">{f.where}</code>}
          <p className="mt-1 type-caption text-body">{f.body}</p>
        </div>
      ))}
    </div>
  );
}

function Lists({ diagram }: { diagram: Diagram }) {
  const most = Math.max(...(diagram.lists ?? []).map((l) => l.items.length), 1);
  return (
    <div className="flex flex-col gap-3">
      {diagram.lists?.map((l, i) => (
        <div key={l.name}>
          <div className="mb-1 flex items-center gap-2 type-caption">
            <span className="font-medium text-ink">{l.name}</span>
            <span className="tabular-nums text-muted-ink">{l.items.length}</span>
            <div
              className="h-1 rounded-full"
              style={{ width: `${(l.items.length / most) * 120}px`, background: accent(i) }}
            />
            {l.note && <span className="truncate text-muted-ink">{l.note}</span>}
          </div>
          <div className="flex flex-wrap gap-1">
            {l.items.map((it) => (
              <code key={it} className="rounded-[4px] bg-code-bg px-1.5 py-0.5 text-[11px] text-ink">
                {it}
              </code>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
