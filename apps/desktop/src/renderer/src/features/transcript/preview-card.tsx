import { type PreviewMessage, previewUrl } from "@shared/preview";
import { AppWindowIcon, CircleAlertIcon, RotateCwIcon } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ToolItem } from "./group-items";

/** The thread a transcript belongs to, whose saved previews its cards load. */
export const PreviewThreadContext = createContext<string | null>(null);

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 640;

/** A component the agent rendered, live in a sandboxed frame that can't reach the app, its files or the network. */
export function PreviewCard({ call }: { call: ToolItem }) {
  const threadId = useContext(PreviewThreadContext);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const title = call.summary ?? "Preview";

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
                className="inline-flex size-6 items-center justify-center rounded-full text-muted-ink hover:bg-surface-soft hover:text-ink"
                onClick={() => {
                  setError(null);
                  setReloads((n) => n + 1);
                }}
              />
            }
          >
            <RotateCwIcon size={12} />
          </TooltipTrigger>
          <TooltipContent>Reload</TooltipContent>
        </Tooltip>
      </div>
      <div className="mx-2 mb-2 overflow-hidden rounded-[12px] border border-hairline-soft bg-white">
        <iframe
          key={reloads}
          ref={frame}
          title={title}
          src={previewUrl(threadId, call.id)}
          // No allow-same-origin: the page gets an opaque origin, so it can't touch the app or other previews.
          sandbox="allow-scripts allow-forms"
          className="block w-full border-0"
          style={{ height }}
        />
      </div>
      {error && (
        <div className="flex items-start gap-1.5 px-4 pb-2.5 type-caption text-warning-ink">
          <CircleAlertIcon size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0 wrap-break-word">{error}</span>
        </div>
      )}
    </div>
  );
}
