import {type CSSProperties, useEffect, useState} from 'react';

/** How far content fades out at an edge it is scrolling past. */
const FADE = 40;

/**
 * Fades a scroll container's content out at the bottom edge, but only with more content below, so a page at rest
 * keeps its last line sharp. Content then dissolves into the composer instead of being cut at a hard line. The top
 * edge stays sharp: it meets the window's top bar, whose border already marks it, and sticky toolbars live there.
 * A page with a bar stuck to the bottom (`data-sticky-footer`, e.g. Save and Cancel) gets no fade: it would dim the bar,
 * which fades the content above it itself.
 */
export function useScrollFade<T extends HTMLElement>() {
  // A callback ref, not useRef: the element can mount after the first render, and the effect must see it when it does.
  const [el, ref] = useState<T | null>(null);
  const [bottomEdge, setBottomEdge] = useState(false);

  useEffect(() => {
    if (!el) return;

    const update = () => {
      // A pixel of slack: zoomed layouts can leave the bottom a fraction short.
      setBottomEdge(
        el.scrollTop + el.clientHeight < el.scrollHeight - 1 &&
          !el.querySelector('[data-sticky-footer]'),
      );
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
    children.observe(el, {childList: true});
    el.addEventListener('scroll', update, {passive: true});
    update();

    return () => {
      el.removeEventListener('scroll', update);
      resize.disconnect();
      children.disconnect();
    };
  }, [el]);

  if (!bottomEdge) return [ref, undefined, el] as const;

  const mask = `linear-gradient(to bottom, black calc(100% - ${FADE}px), transparent)`;
  const style: CSSProperties = {maskImage: mask, WebkitMaskImage: mask};

  return [ref, style, el] as const;
}
