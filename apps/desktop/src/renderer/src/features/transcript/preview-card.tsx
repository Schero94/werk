import { type PreviewMessage, type PreviewPage, previewPages, previewUrl } from "@shared/preview";
import { AppWindowIcon, CircleAlertIcon, RotateCwIcon } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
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

/**
 * A page the agent built, live in sandboxed frames that can't reach the app, its files or the network. Several pages
 * show side by side, each with a button to choose it.
 */
export function PreviewCard({ call }: { call: ToolItem }) {
  const { threadId, onDraft } = useContext(PreviewContext);
  const { title, pages } = previewPages(call.input);
  const [reloads, setReloads] = useState(0);
  const several = pages.length > 1;

  if (!threadId) return null;
  return (
    <div className="overflow-hidden rounded-[16px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-2 type-small font-medium text-ink">
        <AppWindowIcon size={14} className="text-muted-ink" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label="Reload preview"
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-ink hover:bg-surface-soft hover:text-ink"
                onClick={() => setReloads((n) => n + 1)}
              />
            }
          >
            <RotateCwIcon size={12} />
          </TooltipTrigger>
          <TooltipContent>Reload</TooltipContent>
        </Tooltip>
      </div>
      <div className="flex gap-2 overflow-x-auto px-2 pb-2">
        {pages.map((page) => (
          <PreviewPane
            key={`${page.file}-${reloads}`}
            src={previewUrl(threadId, call.id, page.file)}
            page={page}
            labelled={several}
            onChoose={several && onDraft ? () => onDraft(`Let's go with "${page.label}" from "${title}".`) : undefined}
          />
        ))}
      </div>
    </div>
  );
}

function PreviewPane({
  src,
  page,
  labelled,
  onChoose,
}: {
  src: string;
  page: PreviewPage;
  labelled: boolean;
  onChoose?: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const msg = e.data as PreviewMessage;
      if (msg?.source !== "rokura-preview") return;
      if (msg.type === "height") setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(msg.height))));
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
        <div className="flex h-6 items-center gap-2 px-1">
          <span className="min-w-0 flex-1 truncate type-caption font-medium text-muted-ink">{page.label}</span>
          {onChoose && (
            <button
              type="button"
              onClick={onChoose}
              className="shrink-0 cursor-pointer rounded-full border border-hairline-soft bg-surface px-2 type-caption leading-5 text-ink transition-colors hover:bg-surface-soft"
            >
              Choose
            </button>
          )}
        </div>
      )}
      <div className="overflow-hidden rounded-[12px] border border-hairline-soft bg-white">
        <iframe
          ref={frame}
          title={page.label}
          src={src}
          // No allow-same-origin: the page gets an opaque origin, so it can't touch the app or other previews.
          sandbox="allow-scripts allow-forms"
          className="block w-full border-0"
          style={{ height }}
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
