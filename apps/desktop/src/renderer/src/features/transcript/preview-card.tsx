import { type PreviewMessage, type PreviewPage, previewPages, previewUrl } from "@shared/preview";
import { AppWindowIcon, CircleAlertIcon, Maximize2Icon, RotateCwIcon, XIcon } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ToolItem } from "./group-items";

/** What preview cards need from the transcript around them. */
export const PreviewContext = createContext<{
  /** The thread whose saved previews the cards load; null hides them. */
  threadId: string | null;
  /** Puts text in the composer, for the user to send; absent hides the Choose buttons. */
  onDraft?: (text: string) => void;
}>({ threadId: null });

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 720;
const MIN_PAGE_WIDTH = 240;
/** Pages without a fixed width lay out at a desktop window's size, then shrink to fit their column. */
const DESKTOP_WIDTH = 1280;
const DESKTOP_HEIGHT = 800;
/** A page that fits unscaled starts this tall, and grows with what it reports. */
const START_HEIGHT = 240;

const pillClass =
  "shrink-0 cursor-pointer rounded-full border border-hairline-soft bg-surface px-2 type-caption leading-5 text-ink transition-colors hover:bg-surface-soft";
const iconButtonClass =
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-ink hover:bg-surface-soft hover:text-ink";

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<button type="button" aria-label={label} className={iconButtonClass} onClick={onClick} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A page the agent built, live in sandboxed frames that can't reach the app, its files or the network. Several pages
 * show side by side, each with a button to choose it; any of them opens full size.
 */
export function PreviewCard({ call }: { call: ToolItem }) {
  const { threadId, onDraft } = useContext(PreviewContext);
  const { title, pages } = previewPages(call.input);
  const [reloads, setReloads] = useState(0);
  const [expanded, setExpanded] = useState<number | null>(null);
  const several = pages.length > 1;

  if (!threadId) return null;
  const src = (page: PreviewPage) => previewUrl(threadId, call.id, page.file);
  const choose = (page: PreviewPage) =>
    several && onDraft ? () => onDraft(`Let's go with "${page.label}" from "${title}".`) : undefined;
  return (
    <div className="overflow-hidden rounded-[16px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-2 type-small font-medium text-ink">
        <AppWindowIcon size={14} className="text-muted-ink" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {!several && (
          <IconButton label="Open full size" onClick={() => setExpanded(0)}>
            <Maximize2Icon size={12} />
          </IconButton>
        )}
        <IconButton label="Reload" onClick={() => setReloads((n) => n + 1)}>
          <RotateCwIcon size={12} />
        </IconButton>
      </div>
      <div className="flex gap-2 overflow-x-auto px-2 pb-2">
        {pages.map((page, i) => (
          <PreviewPane
            key={`${page.file}-${reloads}`}
            src={src(page)}
            page={page}
            labelled={several}
            onChoose={choose(page)}
            onExpand={() => setExpanded(i)}
          />
        ))}
      </div>
      {expanded !== null && (
        <ExpandedPreview
          title={title}
          pages={pages}
          index={expanded}
          src={src}
          choose={choose}
          onIndex={setExpanded}
          onClose={() => setExpanded(null)}
        />
      )}
    </div>
  );
}

function PreviewPane({
  src,
  page,
  labelled,
  onChoose,
  onExpand,
}: {
  src: string;
  page: PreviewPage;
  labelled: boolean;
  onChoose?: () => void;
  onExpand: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  const [reported, setReported] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A fixed-width page shows at its own size; any other lays out at desktop width, scaled down to the column.
  const layoutWidth = page.width ?? DESKTOP_WIDTH;
  const scale = page.width || !boxWidth ? 1 : Math.min(1, boxWidth / layoutWidth);
  const scaled = scale < 1;
  // Heights are in the page's own pixels; the cap applies to what the card shows.
  const height = Math.min(
    MAX_HEIGHT / scale,
    Math.max(MIN_HEIGHT, reported ?? (page.width ? START_HEIGHT : scaled ? DESKTOP_HEIGHT : START_HEIGHT)),
  );

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || page.width) return;
    const observer = new ResizeObserver(() => setBoxWidth(el.clientWidth));
    observer.observe(el);
    setBoxWidth(el.clientWidth);
    return () => observer.disconnect();
  }, [page.width]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const msg = e.data as PreviewMessage;
      if (msg?.source !== "rokura-preview") return;
      if (msg.type === "height") setReported(Math.ceil(msg.height));
      else if (msg.type === "error") setError(msg.message);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <div
      className="flex min-w-0 flex-col gap-1.5"
      style={page.width ? { width: page.width, flex: "none" } : { flex: "1 1 0", minWidth: MIN_PAGE_WIDTH }}
    >
      {labelled && (
        <div className="flex h-6 items-center gap-1 px-1">
          <span className="min-w-0 flex-1 truncate type-caption font-medium text-muted-ink">{page.label}</span>
          <IconButton label="Open full size" onClick={onExpand}>
            <Maximize2Icon size={12} />
          </IconButton>
          {onChoose && (
            <button type="button" onClick={onChoose} className={pillClass}>
              Choose
            </button>
          )}
        </div>
      )}
      <div
        ref={box}
        className="overflow-hidden rounded-[12px] border border-hairline-soft bg-white"
        style={{ height: height * scale }}
      >
        <iframe
          ref={frame}
          title={page.label}
          src={src}
          // No allow-same-origin: the page gets an opaque origin, so it can't touch the app or other previews.
          sandbox="allow-scripts allow-forms"
          className="block border-0"
          style={
            scaled
              ? { width: layoutWidth, height, transform: `scale(${scale})`, transformOrigin: "0 0" }
              : { width: "100%", height }
          }
        />
      </div>
      {error && (
        <div className="flex items-start gap-1.5 px-1 type-caption text-warning-ink">
          <CircleAlertIcon size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0 wrap-break-word">{error}</span>
        </div>
      )}
    </div>
  );
}

/** One of the preview's pages at full size over the app, with the others a click away. */
function ExpandedPreview({
  title,
  pages,
  index,
  src,
  choose,
  onIndex,
  onClose,
}: {
  title: string;
  pages: PreviewPage[];
  index: number;
  src: (page: PreviewPage) => string;
  choose: (page: PreviewPage) => (() => void) | undefined;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const page = pages[index] ?? pages[0]!;
  const onChoose = choose(page);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[calc(100dvh-3rem)] max-h-none w-[calc(100vw-3rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
      >
        <div className="flex items-center gap-3 border-b border-hairline-soft px-4 py-2.5">
          <AppWindowIcon size={14} className="shrink-0 text-muted-ink" />
          <DialogTitle className="min-w-0 truncate pr-0 type-small font-medium">{title}</DialogTitle>
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {pages.length > 1 &&
              pages.map((p, i) => (
                <button
                  key={p.file}
                  type="button"
                  aria-pressed={i === index}
                  onClick={() => onIndex(i)}
                  className={`shrink-0 cursor-pointer rounded-full px-2.5 type-caption leading-6 transition-colors ${
                    i === index ? "bg-surface-card font-medium text-ink" : "text-muted-ink hover:text-ink"
                  }`}
                >
                  {p.label}
                </button>
              ))}
          </div>
          {onChoose && (
            <button
              type="button"
              className={pillClass}
              onClick={() => {
                onChoose();
                onClose();
              }}
            >
              Choose {page.label}
            </button>
          )}
          <DialogClose render={<button type="button" aria-label="Close" className={iconButtonClass} />}>
            <XIcon size={14} />
          </DialogClose>
        </div>
        <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-surface-soft">
          <iframe
            key={page.file}
            title={page.label}
            src={src(page)}
            sandbox="allow-scripts allow-forms"
            className="block h-full shrink-0 border-0 bg-white"
            style={{ width: page.width ?? "100%" }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
