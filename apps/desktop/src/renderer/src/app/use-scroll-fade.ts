import { type CSSProperties, useEffect, useState } from "react";

/** How far content fades out at an edge it is scrolling past. */
const FADE = 40;

/**
 * Fades a scroll container's content out at the top and bottom edges, but only at an edge with more content beyond
 * it, so a page at rest keeps its first and last lines sharp. Content then dissolves into the title bar and the
 * composer instead of being cut at a hard line.
 */
export function useScrollFade<T extends HTMLElement>() {
  // A callback ref, not useRef: the element can mount after the first render, and the effect must see it when it does.
  const [el, ref] = useState<T | null>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });

  useEffect(() => {
    if (!el) return;
    const update = () => {
      const top = el.scrollTop > 0;
      // A pixel of slack: zoomed layouts can leave the bottom a fraction short.
      const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setEdges((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };
    // The content changes height without scrolling (a turn streaming in, a page switch), so watch it as well.
    const resize = new ResizeObserver(update);
    const watch = () => {
      resize.disconnect();
      resize.observe(el);
      for (const child of el.children) resize.observe(child);
    };
    const children = new MutationObserver(watch);
    watch();
    children.observe(el, { childList: true });
    el.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      el.removeEventListener("scroll", update);
      resize.disconnect();
      children.disconnect();
    };
  }, [el]);

  const top = edges.top ? FADE : 0;
  const bottom = edges.bottom ? FADE : 0;
  const mask = `linear-gradient(to bottom, transparent, black ${top}px, black calc(100% - ${bottom}px), transparent)`;
  const style: CSSProperties = { maskImage: mask, WebkitMaskImage: mask };
  return [ref, style] as const;
}
