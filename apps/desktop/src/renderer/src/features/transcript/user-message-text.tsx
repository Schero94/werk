import { useLayoutEffect, useRef, useState } from "react";

/** Height a user message is cut to before it fades out behind "Show more" (about 10 lines). */
const COLLAPSED_PX = 240;

/** A sent user message's text bubble; long ones collapse with a fade and a "Show more" toggle. */
export function UserMessageText({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure the full text height, so the bubble's width changes (window resize) re-decide it.
    const measure = () => setOverflows(el.scrollHeight > COLLAPSED_PX + 24);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const collapsed = overflows && !open;
  return (
    <div className="flex flex-col items-end gap-1">
      <div
        ref={ref}
        className="relative overflow-hidden rounded-[20px] rounded-br-[6px] bg-surface-card px-4 py-2.5 whitespace-pre-wrap wrap-break-word text-ink"
        style={collapsed ? { maxHeight: COLLAPSED_PX } : undefined}
      >
        {text}
        {collapsed && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-surface-card to-transparent" />
        )}
      </div>
      {overflows && (
        <button
          type="button"
          className="px-1.5 type-small text-muted hover:text-ink"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
