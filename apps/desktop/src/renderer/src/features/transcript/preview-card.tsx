import {
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  PREVIEW_TOOLS,
  type PreviewMessage,
  type PreviewPage,
  previewPages,
  previewThumbUrl,
  previewUrl,
} from "@shared/preview";
import { cn } from "cn";
import {
  AppWindowIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  Maximize2Icon,
  SparklesIcon,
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
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SidebarFrame, SidebarNav, SidebarScroll, SidebarSection, SidebarTop } from "@/features/sidebar";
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

/** How a preview's error gets to the assistant: sent now, or queued behind the running turn. */
export interface PreviewFix {
  /** A turn is running, so a fix queues instead of sending. */
  busy: boolean;
  /** Sends `text`, or queues it, replacing a fix for the same preview (`key`) already waiting. */
  send: (text: string, key: string) => void;
  /** A fix for `key` is waiting in the queue. */
  queued: (key: string) => boolean;
  /** Takes the fix for `key` back out of the queue. */
  unqueue: (key: string) => void;
}

const PreviewContext = createContext<{
  threadId: string | null;
  onDraft?: (text: string) => void;
  fix?: PreviewFix;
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
  fix,
  host,
  sidebarHost,
  children,
}: {
  /** The thread whose saved previews load; null hides the cards. */
  threadId: string | null;
  items: Item[];
  /** Puts text in the composer, for the user to send; absent hides the Choose buttons. */
  onDraft?: (text: string) => void;
  /** Sends or queues a fix for a page that throws; absent hides the Fix it button. */
  fix?: PreviewFix;
  /** Where the full-size view goes; absent covers the window. */
  host?: HTMLElement | null;
  /** Where the full-size view's versions and controls go, over the app's sidebar; absent keeps them in the view. */
  sidebarHost?: HTMLElement | null;
  children: ReactNode;
}) {
  const [at, setAt] = useState<Open | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another thread's previews aren't this one's
  useEffect(() => setAt(null), [threadId]);

  const calls = items.filter((i): i is ToolItem => i.kind === "tool" && PREVIEW_TOOLS.has(i.tool) && i.status === "ok");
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
    () => ({ threadId, onDraft, fix, groups, groupOf, open: setAt }),
    [threadId, onDraft, fix, groups, groupOf],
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
            sidebarHost={sidebarHost ?? null}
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

/** How tall a page's thumbnail is in the transcript, when it has siblings and when it's the only one. */
const THUMB_HEIGHT = 130;
const THUMB_HEIGHT_ALONE = 200;

/** A page as it first renders, captured once; a quiet placeholder while it's made or if it can't be. */
function Thumb({ src, label, width, className }: { src: string; label: string; width?: number; className?: string }) {
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  return (
    <div
      className={cn("relative overflow-hidden rounded-[8px] border border-hairline-soft bg-surface", className)}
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
    // As wide as its thumbnails, not the whole transcript; the header doesn't widen it.
    <div className="w-fit max-w-full min-w-72 rounded-[16px] border border-hairline bg-surface-card">
      <div className="flex w-0 min-w-full items-center gap-2 px-3.5 pt-2.5 pb-2">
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
          <div
            key={page.file}
            className="group/page flex shrink-0 flex-col gap-1.5"
            // Sized by height, so a narrow page stays a narrow card instead of a tall one.
            style={{
              width: (several ? THUMB_HEIGHT : THUMB_HEIGHT_ALONE) * ((page.width ?? DESKTOP_WIDTH) / DESKTOP_HEIGHT),
            }}
          >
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

/** Which preview a frame shows, for naming it in a fix. */
interface FrameOf {
  title: string;
  n: number;
  /** The page's label, when the iteration has several. */
  label?: string;
}

/** Names a preview's version in a fix; a queued fix with it is the one a newer error replaces. */
function fixKey(of: FrameOf): string {
  return `"${of.title}"${of.label ? ` (${of.label})` : ""} v${of.n}`;
}

/** The message Fix it sends. */
function fixText(of: FrameOf, error: string): string {
  return `The preview ${fixKey(of)} throws an error:\n\n\`\`\`\n${error}\n\`\`\`\n\nFix it and show the preview again.`;
}

/**
 * A page's error over the bottom of its frame, as a card with one action: Fix it sends the error to the assistant, or
 * queues it while a turn runs. Then it says so, until the next version replaces this one.
 */
function ErrorToast({ error, of, onDismiss }: { error: string; of?: FrameOf; onDismiss: () => void }) {
  const { fix } = useContext(PreviewContext);
  const [details, setDetails] = useState(false);
  const [sent, setSent] = useState(false);
  const key = of ? fixKey(of) : null;
  const queued = !!(fix && key && fix.queued(key));
  // Sent while idle: the assistant is on it. Sent while busy and since taken out of the queue: offer it again.
  const fixing = sent && !queued && fix?.busy;

  const icon = (tone: "error" | "quiet", children: ReactNode) => (
    <span
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full",
        tone === "error" ? "bg-warning-soft text-danger" : "bg-surface-card text-muted-ink",
      )}
    >
      {children}
    </span>
  );
  const close = (
    <IconButton label="Dismiss" onClick={onDismiss} className="rounded-(--radius-control)">
      <XIcon size={13} />
    </IconButton>
  );

  let body: ReactNode;
  if (queued && key && fix) {
    body = (
      <>
        {icon("quiet", <CheckIcon size={13} />)}
        <div className="min-w-0 flex-1">
          <div className="type-small font-medium text-ink">Fix queued</div>
          <div className="type-caption text-muted-ink">Sends after the current response</div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="rounded-(--radius-button-sm)"
          onClick={() => {
            fix.unqueue(key);
            setSent(false);
          }}
        >
          Undo
        </Button>
        {close}
      </>
    );
  } else if (fixing) {
    body = (
      <>
        {icon("quiet", <LoaderCircleIcon size={13} className="animate-spin" />)}
        <div className="min-w-0 flex-1">
          <div className="type-small font-medium text-ink">Assistant is fixing this</div>
          <div className="type-caption text-muted-ink">A new version will appear in this preview</div>
        </div>
        {close}
      </>
    );
  } else {
    body = (
      <>
        {icon("error", <CircleAlertIcon size={13} />)}
        <div className="min-w-0 flex-1">
          <div className="type-small font-medium text-ink">This preview hit an error</div>
          <div
            className={cn(
              "type-code text-[11px] text-muted-ink",
              details ? "wrap-break-word whitespace-pre-wrap" : "truncate",
            )}
          >
            {error}
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="rounded-(--radius-button-sm)"
          aria-expanded={details}
          onClick={() => setDetails((d) => !d)}
        >
          Details
          <ChevronDownIcon className={cn("transition-transform", details && "rotate-180")} />
        </Button>
        {fix && key && of && (
          <Button
            size="sm"
            className="rounded-(--radius-button-sm)"
            onClick={() => {
              fix.send(fixText(of, error), key);
              setSent(true);
            }}
          >
            {!fix.busy && <SparklesIcon />}
            {fix.busy ? "Queue fix" : "Fix it"}
          </Button>
        )}
        {close}
      </>
    );
  }

  return (
    <div className="absolute inset-x-0 bottom-3 flex justify-center px-4">
      <div
        role="alert"
        className={cn(
          "flex w-full max-w-xl gap-2.5 rounded-(--radius-card) border border-hairline bg-surface py-2 pr-2 pl-2.5 shadow-(--shadow-md) animate-in fade-in-0 slide-in-from-bottom-1",
          details ? "items-start" : "items-center",
        )}
      >
        {body}
      </div>
    </div>
  );
}

/** A live page laid out at its own size and scaled down to fit its box, with any error it reports. */
function FitFrame({
  src,
  page,
  of,
  interactive = true,
}: {
  src: string;
  page: PreviewPage;
  /** Which preview this is, for Fix it; absent shows the error without it. */
  of?: FrameOf;
  interactive?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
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
      {error && !dismissed && <ErrorToast error={error} of={of} onDismiss={() => setDismissed(true)} />}
    </div>
  );
}

type Mode = "single" | "compare";

const MODES: { value: Mode; label: string; icon: ReactNode }[] = [
  { value: "single", label: "Single", icon: <SquareIcon size={12} /> },
  { value: "compare", label: "Compare", icon: <SplitIcon size={12} /> },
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
 * The full-size view's side panel, laid out like the app's settings navigation: how to view the pages, then every
 * iteration's pages as thumbnails, newest first, and the Choose button for the one shown.
 */
function PreviewPanel({
  threadId,
  iterations,
  it,
  index,
  mode,
  onMode,
  baseIndex,
  onBaseIndex,
  onAt,
  onDraft,
  onClose,
}: {
  threadId: string;
  iterations: Iteration[];
  it: Iteration;
  index: number;
  mode: Mode;
  onMode: (mode: Mode) => void;
  baseIndex: number;
  onBaseIndex: (index: number) => void;
  onAt: (n: number, page: number) => void;
  onDraft?: (text: string) => void;
  onClose: () => void;
}) {
  const page = it.pages[index]!;
  const several = it.pages.length > 1;
  const comparing = several && mode === "compare";
  return (
    <>
      <div className="shrink-0 px-2 pb-2">
        <SidebarNav onClick={onClose}>
          <ChevronLeftIcon size={14} />
          Back to chat
        </SidebarNav>
      </div>
      <SidebarScroll>
        {several && (
          <>
            <SidebarSection>View</SidebarSection>
            <div className="flex flex-col gap-2 px-1">
              <div className="grid grid-cols-2 rounded-(--radius-sm) bg-surface-card p-0.5">
                {MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    aria-pressed={m.value === mode}
                    onClick={() => onMode(m.value)}
                    className={cn(
                      "flex cursor-pointer items-center justify-center gap-1.5 rounded-[calc(var(--radius-sm)-2px)] type-small leading-7 transition-colors [&_svg]:text-current",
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
              {comparing && (
                <div className="flex flex-col gap-1">
                  <span className="px-1 type-caption text-muted-ink">Against</span>
                  <Select
                    value={String(baseIndex)}
                    onValueChange={(v) => v != null && onBaseIndex(Number(v))}
                    items={it.pages.map((p, i) => ({ value: String(i), label: p.label }))}
                  >
                    <SelectTrigger size="sm" className="w-full bg-surface type-small" aria-label="Compare against">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {it.pages.map((p, i) => (
                        <SelectItem key={p.file} value={String(i)}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </>
        )}

        {iterations.toReversed().map((x) => (
          <section key={x.callId}>
            <SidebarSection className="flex items-center gap-1.5">
              {iterations.length > 1 ? (
                <>
                  <span className="shrink-0 text-ink">v{x.n}</span>
                  {x.title !== it.title && <span className="min-w-0 truncate">{x.title}</span>}
                </>
              ) : (
                "Versions"
              )}
            </SidebarSection>
            <div className="flex flex-col gap-2 px-1">
              {x.pages.map((p, i) => {
                const active = x.n === it.n && i === index;
                const base = comparing && x.n === it.n && i === baseIndex && !active;
                return (
                  <button
                    key={p.file}
                    type="button"
                    aria-current={active}
                    onClick={() => onAt(x.n, i)}
                    className={cn(
                      "group/thumb flex cursor-pointer flex-col gap-1.5 rounded-(--radius-sm) p-1.5 text-left transition-colors",
                      active ? "bg-surface shadow-(--shadow-sm) ring-1 ring-hairline" : "hover:bg-surface-card",
                    )}
                  >
                    <Thumb
                      src={previewThumbUrl(threadId, x.callId, p)}
                      label={p.label}
                      width={p.width}
                      className={cn("max-h-40", !active && "opacity-80 group-hover/thumb:opacity-100")}
                    />
                    <span className="flex items-center gap-1.5 px-0.5">
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate type-small",
                          active ? "font-medium text-ink" : "text-body-strong",
                        )}
                      >
                        {p.label}
                      </span>
                      {base && (
                        <span className="shrink-0 rounded-full bg-surface-card px-1.5 type-caption leading-5 text-muted-ink">
                          Against
                        </span>
                      )}
                      {x.n === it.n && several && i < 9 && (
                        <kbd className="shrink-0 font-sans type-caption text-muted-soft">{i + 1}</kbd>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </SidebarScroll>
      {several && onDraft && (
        <div className="shrink-0 border-t border-hairline-soft p-3">
          {/* A quiet surface button: the highlighted thumbnail already says which version this is. */}
          <button
            type="button"
            title={`Choose ${page.label}`}
            onClick={() => {
              onDraft(choiceText(page, it, iterations.length));
              onClose();
            }}
            className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-(--radius-sm) border border-hairline-soft bg-surface type-small font-medium text-ink shadow-(--shadow-sm) transition-colors hover:bg-surface-card"
          >
            <CheckIcon size={13} className="shrink-0 text-muted-ink" />
            <span className="truncate">Choose this version</span>
          </button>
        </div>
      )}
    </>
  );
}

/**
 * One page of a group full size, over the main area. Pages of the open iteration flip with the arrow keys or 1–9 and
 * compare with a slider; a side panel, over the app's sidebar when it's open, reaches every iteration.
 */
function FullView({
  threadId,
  iterations,
  at,
  onAt,
  onDraft,
  onClose,
  sidebarHost,
  className,
}: {
  threadId: string;
  iterations: Iteration[];
  at: Open;
  onAt: (at: Open) => void;
  onDraft?: (text: string) => void;
  onClose: () => void;
  sidebarHost: HTMLElement | null;
  className: string;
}) {
  const it = iterations.find((i) => i.n === at.n) ?? iterations.at(-1)!;
  const index = Math.min(at.page, it.pages.length - 1);
  const page = it.pages[index]!;
  const several = it.pages.length > 1;
  const [mode, setMode] = useState<Mode>("single");
  const [baseIndex, setBaseIndex] = useState(0);
  const basePage = it.pages[Math.min(baseIndex, it.pages.length - 1)]!;
  const comparing = several && mode === "compare";
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);

  const frame = (p: PreviewPage) => ({ src: previewUrl(threadId, it.callId, p.file), page: p });
  const go = (page: number) => onAt({ group: at.group, n: it.n, page });
  const flip = (d: number) => go((index + d + it.pages.length) % it.pages.length);
  const onKeyDown = (e: React.KeyboardEvent) => {
    // Keys in the panel's picker are its own, even through the portal.
    if (e.target instanceof Element && e.target.closest('[role="listbox"],[role="option"],[role="combobox"]')) return;
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowRight" && several) flip(1);
    else if (e.key === "ArrowLeft" && several) flip(-1);
    else if (/^[1-9]$/.test(e.key) && Number(e.key) <= it.pages.length) go(Number(e.key) - 1);
    else return;
    e.preventDefault();
  };

  const panel = (
    <PreviewPanel
      threadId={threadId}
      iterations={iterations}
      it={it}
      index={index}
      mode={mode}
      onMode={setMode}
      baseIndex={Math.min(baseIndex, it.pages.length - 1)}
      onBaseIndex={setBaseIndex}
      onAt={(n, page) => onAt({ group: at.group, n, page })}
      onDraft={onDraft}
      onClose={onClose}
    />
  );

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-label={it.title}
      onKeyDown={onKeyDown}
      className={cn("z-40 flex animate-in bg-surface-soft outline-none duration-150 fade-in-0", className)}
    >
      {/* One page with no other iterations has nothing to pick or compare: the app's sidebar stays as it was. */}
      {!several && iterations.length === 1 ? null : sidebarHost ? (
        createPortal(
          <SidebarFrame className="animate-in duration-150 fade-in-0">
            <SidebarTop />
            {panel}
          </SidebarFrame>,
          sidebarHost,
        )
      ) : (
        // The app's sidebar is hidden: the panel takes the view's left edge instead.
        <aside className="flex w-[248px] shrink-0 flex-col border-r border-hairline-soft pt-3 [background:var(--color-canvas)]">
          {panel}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 px-4 py-2">
          <AppWindowIcon size={14} className="shrink-0 text-muted-ink" />
          <span className="min-w-0 truncate type-small font-medium text-ink">{it.title}</span>
          <span className="shrink-0 type-caption text-muted-ink">
            {iterations.length > 1 && `v${it.n}`}
            {iterations.length > 1 && several && " · "}
            {several && page.label}
          </span>
          <span className="flex-1" />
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
          {comparing ? (
            <SliderCompare key={`${basePage.file}-${page.file}`} shown={frame(page)} base={frame(basePage)} />
          ) : (
            <FitFrame
              key={`${it.callId}-${page.file}`}
              {...frame(page)}
              of={{ title: it.title, n: it.n, label: several ? page.label : undefined }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
