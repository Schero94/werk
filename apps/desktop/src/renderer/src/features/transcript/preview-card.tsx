import {
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  type PreviewMessage,
  type PreviewPage,
  previewPages,
  previewThumbUrl,
  previewUrl,
  SHOW_PREVIEW,
} from "@shared/preview";
import { cn } from "cn";
import {
  AppWindowIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  Columns2Icon,
  Maximize2Icon,
  SplitIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ToolItem } from "./group-items";
import type { Item } from "./transcript-reducer";

/** One show_preview call: an iteration of its group. */
interface Iteration {
  callId: string;
  /** 1-based, in the order they were shown. */
  n: number;
  title: string;
  pages: PreviewPage[];
}

/** Which page of which iteration the full-size view shows. */
interface Open {
  group: string;
  n: number;
  page: number;
}

const PreviewContext = createContext<{
  threadId: string | null;
  onDraft?: (text: string) => void;
  /** Each group's iterations, oldest first. */
  groups: Map<string, Iteration[]>;
  /** The group of each call. */
  groupOf: Map<string, string>;
  open: (at: Open) => void;
}>({ threadId: null, groups: new Map(), groupOf: new Map(), open: () => {} });

/**
 * Gathers the thread's previews into groups of iterations, and shows one of them full size over `host` (the app's
 * main area) when a card opens it. Cards render inside it.
 */
export function PreviewProvider({
  threadId,
  items,
  onDraft,
  host,
  children,
}: {
  /** The thread whose saved previews load; null hides the cards. */
  threadId: string | null;
  items: Item[];
  /** Puts text in the composer, for the user to send; absent hides the Choose buttons. */
  onDraft?: (text: string) => void;
  /** Where the full-size view goes; absent covers the window. */
  host?: HTMLElement | null;
  children: ReactNode;
}) {
  const [at, setAt] = useState<Open | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another thread's previews aren't this one's
  useEffect(() => setAt(null), [threadId]);

  const calls = items.filter((i): i is ToolItem => i.kind === "tool" && i.tool === SHOW_PREVIEW && i.status === "ok");
  const key = calls.map((c) => c.id).join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: recomputed when the set of previews changes, not on every item
  const { groups, groupOf } = useMemo(() => {
    const groups = new Map<string, Iteration[]>();
    const groupOf = new Map<string, string>();
    for (const call of calls) {
      const { title, group, pages } = previewPages(call.input);
      const list = groups.get(group) ?? [];
      list.push({ callId: call.id, n: list.length + 1, title, pages });
      groups.set(group, list);
      groupOf.set(call.id, group);
    }
    return { groups, groupOf };
  }, [key]);

  const value = useMemo(
    () => ({ threadId, onDraft, groups, groupOf, open: setAt }),
    [threadId, onDraft, groups, groupOf],
  );
  const iterations = at ? groups.get(at.group) : undefined;
  return (
    <PreviewContext.Provider value={value}>
      {children}
      {threadId &&
        at &&
        iterations &&
        createPortal(
          <FullView
            threadId={threadId}
            iterations={iterations}
            at={at}
            onAt={setAt}
            onDraft={onDraft}
            onClose={() => setAt(null)}
            className={host ? "absolute inset-0" : "fixed inset-0"}
          />,
          host ?? document.body,
        )}
    </PreviewContext.Provider>
  );
}

const pillClass =
  "shrink-0 cursor-pointer rounded-full border border-hairline-soft bg-surface px-2 type-caption leading-5 text-ink transition-colors hover:bg-surface-soft";
const iconButtonClass =
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-ink hover:bg-surface-soft hover:text-ink";

function IconButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button type="button" aria-label={label} className={cn(iconButtonClass, className)} onClick={onClick} />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The message Choose puts in the composer. */
function choiceText(page: PreviewPage, it: Iteration, iterations: number): string {
  return `Let's go with "${page.label}" from "${it.title}"${iterations > 1 ? ` (v${it.n})` : ""}.`;
}

/** A page as it first renders, captured once; a quiet placeholder while it's made or if it can't be. */
function Thumb({ src, label, width }: { src: string; label: string; width?: number }) {
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  return (
    <div
      className="relative overflow-hidden rounded-[8px] border border-hairline-soft bg-surface"
      style={{ aspectRatio: `${width ?? DESKTOP_WIDTH} / ${DESKTOP_HEIGHT}` }}
    >
      {state !== "ok" && (
        <div
          className={cn(
            "absolute inset-0 flex items-center justify-center bg-surface-soft p-2 text-center type-caption text-muted-soft",
            state === "loading" && "animate-pulse",
          )}
        >
          {state === "failed" ? label : null}
        </div>
      )}
      <img
        src={src}
        alt={label}
        draggable={false}
        onLoad={() => setState("ok")}
        onError={() => setState("failed")}
        className={cn("block size-full object-cover object-top-left", state !== "ok" && "opacity-0")}
      />
    </div>
  );
}

/**
 * A preview in the transcript: each page as a thumbnail that opens full size. Once the same group is shown again,
 * this one shrinks to a line that still opens it.
 */
export function PreviewCard({ call }: { call: ToolItem }) {
  const { threadId, onDraft, groups, groupOf, open } = useContext(PreviewContext);
  if (!threadId) return null;
  const group = groupOf.get(call.id);
  const iterations = group ? groups.get(group) : undefined;
  const it = iterations?.find((i) => i.callId === call.id);
  if (!group || !iterations || !it) return null;
  const latest = iterations.at(-1)!;
  const several = it.pages.length > 1;
  const show = (page: number) => open({ group, n: it.n, page });

  if (it !== latest)
    return (
      <button
        type="button"
        onClick={() => show(0)}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] border border-hairline-soft px-3 py-2 text-left transition-colors hover:bg-surface-card"
      >
        <AppWindowIcon size={14} className="shrink-0 text-muted-ink" />
        <span className="min-w-0 truncate type-small text-ink">{it.title}</span>
        <span className="shrink-0 type-caption text-muted-ink">
          v{it.n}
          {several ? ` · ${it.pages.length} versions` : ""} · replaced by v{latest.n}
        </span>
        <span className="flex-1" />
        <span className="flex shrink-0 gap-1">
          {it.pages.map((page) => (
            <img
              key={page.file}
              src={previewThumbUrl(threadId, it.callId, page)}
              alt=""
              className="h-5 rounded-[3px] border border-hairline-soft bg-surface-soft"
              style={{ aspectRatio: `${page.width ?? DESKTOP_WIDTH} / ${DESKTOP_HEIGHT}` }}
            />
          ))}
        </span>
      </button>
    );

  return (
    <div className="rounded-[16px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-3.5 pt-2.5 pb-2">
        <AppWindowIcon size={14} className="shrink-0 text-muted-ink" />
        <span className="min-w-0 truncate type-small font-medium text-ink">{it.title}</span>
        {iterations.length > 1 && (
          <span className="shrink-0 rounded-full bg-surface px-1.5 type-caption leading-5 text-muted-ink">v{it.n}</span>
        )}
        <span className="flex-1" />
        <IconButton label="Open full size" onClick={() => show(0)}>
          <Maximize2Icon size={12} />
        </IconButton>
      </div>
      <div className="flex gap-2 overflow-x-auto px-2.5 pb-2.5">
        {it.pages.map((page, i) => (
          <div key={page.file} className="group/page flex min-w-[120px] flex-1 flex-col gap-1.5">
            <button
              type="button"
              aria-label={`Open ${page.label} full size`}
              onClick={() => show(i)}
              className="block cursor-zoom-in rounded-[8px] transition-shadow hover:shadow-(--shadow-md)"
            >
              <Thumb src={previewThumbUrl(threadId, it.callId, page)} label={page.label} width={page.width} />
            </button>
            {several && (
              <div className="flex h-5 items-center gap-1 px-0.5">
                <span className="min-w-0 flex-1 truncate type-caption text-muted-ink">{page.label}</span>
                {onDraft && (
                  <button
                    type="button"
                    onClick={() => onDraft(choiceText(page, it, iterations.length))}
                    className={cn(
                      pillClass,
                      "opacity-0 transition-opacity group-hover/page:opacity-100 focus-visible:opacity-100",
                    )}
                  >
                    Choose
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ full-size view

/** A live page laid out at its own size and scaled down to fit its box, with any error it reports. */
function FitFrame({ src, page, interactive = true }: { src: string; page: PreviewPage; interactive?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const msg = e.data as PreviewMessage;
      if (msg?.source === "rokura-preview" && msg.type === "error") setError(msg.message);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const width = page.width ?? DESKTOP_WIDTH;
  // A fixed-width page keeps the box's height; any other is a desktop window.
  const height = page.width ? Math.max(DESKTOP_HEIGHT, size.h) : DESKTOP_HEIGHT;
  const scale = Math.min(1, size.w / width, size.h / height) || 0;
  return (
    <div ref={box} className="relative size-full overflow-hidden">
      {scale > 0 && (
        <div
          className="absolute overflow-hidden rounded-[10px] bg-white shadow-(--shadow-md) ring-1 ring-hairline-soft"
          style={{
            width: width * scale,
            height: height * scale,
            left: (size.w - width * scale) / 2,
            top: (size.h - height * scale) / 2,
          }}
        >
          <iframe
            ref={frame}
            title={page.label}
            src={src}
            // No allow-same-origin: the page gets an opaque origin, so it can't touch the app or other previews.
            sandbox="allow-scripts allow-forms"
            className="block border-0"
            style={{
              width,
              height,
              transform: `scale(${scale})`,
              transformOrigin: "0 0",
              pointerEvents: interactive ? "auto" : "none",
            }}
          />
        </div>
      )}
      {error && (
        <div className="absolute inset-x-0 bottom-2 flex justify-center px-4">
          <div className="flex max-w-xl items-start gap-1.5 rounded-[10px] bg-surface px-2.5 py-1.5 type-caption text-warning-ink shadow-(--shadow-md) ring-1 ring-hairline">
            <CircleAlertIcon size={12} className="mt-0.5 shrink-0" />
            <span className="min-w-0 wrap-break-word">{error}</span>
          </div>
        </div>
      )}
    </div>
  );
}

type Mode = "single" | "side" | "slider";

const MODES: { value: Mode; label: string; icon: ReactNode }[] = [
  { value: "single", label: "Single", icon: <SquareIcon size={11} /> },
  { value: "side", label: "Side by side", icon: <Columns2Icon size={11} /> },
  { value: "slider", label: "Slider", icon: <SplitIcon size={11} /> },
];

/** Two pages over each other, the base one revealed up to a handle the user drags. */
function SliderCompare({
  shown,
  base,
}: {
  shown: { src: string; page: PreviewPage };
  base: { src: string; page: PreviewPage };
}) {
  const [pos, setPos] = useState(50);
  const area = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent) => {
    const r = area.current?.getBoundingClientRect();
    if (r) setPos(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
  };
  const tag =
    "pointer-events-none absolute top-2 rounded-full bg-surface/90 px-2 type-caption leading-5 text-ink shadow-(--shadow-sm)";
  return (
    <div ref={area} className="relative size-full select-none">
      <div className="absolute inset-0">
        <FitFrame {...shown} interactive={false} />
      </div>
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
        <FitFrame {...base} interactive={false} />
      </div>
      <div className={cn(tag, "left-2")}>{base.page.label}</div>
      <div className={cn(tag, "right-2")}>{shown.page.label}</div>
      <div
        role="slider"
        aria-label="Compare"
        aria-valuenow={Math.round(pos)}
        tabIndex={0}
        className="absolute inset-y-0 w-6 -translate-x-1/2 cursor-ew-resize touch-none outline-none"
        style={{ left: `${pos}%` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(e);
        }}
        onPointerMove={(e) => e.buttons && drag(e)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.stopPropagation();
          setPos((p) => Math.max(0, Math.min(100, p + (e.key === "ArrowLeft" ? -5 : 5))));
        }}
      >
        <div className="mx-auto h-full w-0.5 bg-ink/70" />
        <div className="absolute top-1/2 left-1/2 flex size-7 -translate-1/2 items-center justify-center rounded-full bg-surface text-ink shadow-(--shadow-md) ring-1 ring-hairline">
          <SplitIcon size={13} />
        </div>
      </div>
    </div>
  );
}

/**
 * One page of a group full size, over the main area. Pages of the open iteration flip with the arrow keys or 1–9,
 * compare side by side or with a slider, and a filmstrip along the bottom reaches every iteration.
 */
function FullView({
  threadId,
  iterations,
  at,
  onAt,
  onDraft,
  onClose,
  className,
}: {
  threadId: string;
  iterations: Iteration[];
  at: Open;
  onAt: (at: Open) => void;
  onDraft?: (text: string) => void;
  onClose: () => void;
  className: string;
}) {
  const it = iterations.find((i) => i.n === at.n) ?? iterations.at(-1)!;
  const index = Math.min(at.page, it.pages.length - 1);
  const page = it.pages[index]!;
  const several = it.pages.length > 1;
  const [mode, setMode] = useState<Mode>("single");
  const [baseIndex, setBaseIndex] = useState(0);
  const basePage = it.pages[Math.min(baseIndex, it.pages.length - 1)]!;
  const comparing = several && mode !== "single";
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);

  const frame = (p: PreviewPage) => ({ src: previewUrl(threadId, it.callId, p.file), page: p });
  const go = (page: number) => onAt({ group: at.group, n: it.n, page });
  const flip = (d: number) => go((index + d + it.pages.length) % it.pages.length);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLSelectElement) return;
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowRight" && several) flip(1);
    else if (e.key === "ArrowLeft" && several) flip(-1);
    else if (/^[1-9]$/.test(e.key) && Number(e.key) <= it.pages.length) go(Number(e.key) - 1);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-label={it.title}
      onKeyDown={onKeyDown}
      className={cn("z-40 flex animate-in flex-col bg-surface-soft outline-none duration-150 fade-in-0", className)}
    >
      <div className="flex items-center gap-3 px-4 py-2">
        <AppWindowIcon size={14} className="shrink-0 text-muted-ink" />
        <span className="min-w-0 truncate type-small font-medium text-ink">{it.title}</span>
        <span className="shrink-0 type-caption text-muted-ink">
          {iterations.length > 1 && `v${it.n}`}
          {iterations.length > 1 && several && " · "}
          {several && page.label}
        </span>
        <span className="flex-1" />
        {several && (
          <div className="flex shrink-0 rounded-full bg-surface-card p-0.5">
            {MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                aria-pressed={m.value === mode}
                onClick={() => setMode(m.value)}
                className={cn(
                  "flex cursor-pointer items-center gap-1 rounded-full px-2.5 type-caption leading-6 transition-colors",
                  m.value === mode
                    ? "bg-surface font-medium text-ink shadow-(--shadow-sm)"
                    : "text-muted-ink hover:text-ink",
                )}
              >
                {m.icon}
                {m.label}
              </button>
            ))}
          </div>
        )}
        {comparing && (
          <label className="flex shrink-0 items-center gap-1 type-caption text-muted-ink">
            against
            <select
              value={baseIndex}
              onChange={(e) => setBaseIndex(Number(e.target.value))}
              className="cursor-pointer rounded-full border border-hairline-soft bg-surface px-1.5 leading-6 text-ink"
            >
              {it.pages.map((p, i) => (
                <option key={p.file} value={i}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {several && onDraft && (
          <button
            type="button"
            className={pillClass}
            onClick={() => {
              onDraft(choiceText(page, it, iterations.length));
              onClose();
            }}
          >
            Choose {page.label}
          </button>
        )}
        <IconButton label="Close" onClick={onClose} className="size-7">
          <XIcon size={15} />
        </IconButton>
      </div>

      <div className="relative min-h-0 flex-1 px-10 pt-1 pb-4">
        {several && mode === "single" && (
          <>
            <IconButton
              label="Previous version"
              onClick={() => flip(-1)}
              className="absolute top-1/2 left-1.5 z-10 size-7 -translate-y-1/2 bg-surface shadow-(--shadow-md)"
            >
              <ChevronLeftIcon size={16} />
            </IconButton>
            <IconButton
              label="Next version"
              onClick={() => flip(1)}
              className="absolute top-1/2 right-1.5 z-10 size-7 -translate-y-1/2 bg-surface shadow-(--shadow-md)"
            >
              <ChevronRightIcon size={16} />
            </IconButton>
          </>
        )}
        {comparing && mode === "side" ? (
          <div className="grid size-full grid-cols-2 gap-3">
            {[
              { side: "base", p: basePage },
              { side: "shown", p: page },
            ].map(({ side, p }) => (
              <div key={`${side}-${p.file}`} className="flex min-h-0 flex-col gap-1.5">
                <span className="px-1 type-caption text-muted-ink">{p.label}</span>
                <div className="min-h-0 flex-1">
                  <FitFrame {...frame(p)} />
                </div>
              </div>
            ))}
          </div>
        ) : comparing && mode === "slider" ? (
          <SliderCompare key={`${basePage.file}-${page.file}`} shown={frame(page)} base={frame(basePage)} />
        ) : (
          <FitFrame key={`${it.callId}-${page.file}`} {...frame(page)} />
        )}
      </div>

      {(several || iterations.length > 1) && (
        <div className="flex shrink-0 items-end gap-4 overflow-x-auto border-t border-hairline-soft bg-surface px-4 py-2.5">
          {iterations.map((x) => (
            <div key={x.callId} className="flex shrink-0 flex-col gap-1">
              {iterations.length > 1 && <span className="type-caption text-muted-ink">v{x.n}</span>}
              <div className="flex gap-1.5">
                {x.pages.map((p, i) => {
                  const active = x.n === it.n && i === index;
                  return (
                    <Tooltip key={p.file}>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            aria-label={p.label}
                            aria-current={active}
                            onClick={() => onAt({ group: at.group, n: x.n, page: i })}
                            className={cn(
                              "w-28 cursor-pointer rounded-[8px] border-2 transition-[border-color,opacity]",
                              active ? "border-ink" : "border-transparent opacity-70 hover:opacity-100",
                            )}
                          />
                        }
                      >
                        <Thumb src={previewThumbUrl(threadId, x.callId, p)} label={p.label} width={p.width} />
                      </TooltipTrigger>
                      <TooltipContent>{p.label}</TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
