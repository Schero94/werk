/** How long a scrollbar stays visible after the last scroll event. */
const HIDE_AFTER_MS = 900;

/**
 * Custom WebKit scrollbars are always drawn, unlike macOS overlay ones. base.css hides the thumb
 * unless its element carries data-scrolling, which this sets on whatever element scrolls and
 * clears once scrolling stops. Scroll events don't bubble, so it listens in the capture phase.
 */
export function showScrollbarsWhileScrolling(): void {
  const timers = new WeakMap<Element, number>();
  document.addEventListener(
    'scroll',
    event => {
      const el =
        event.target instanceof Element
          ? event.target
          : document.documentElement;

      window.clearTimeout(timers.get(el));
      if (!el.hasAttribute('data-scrolling'))
        el.setAttribute('data-scrolling', '');
      timers.set(
        el,
        window.setTimeout(
          () => el.removeAttribute('data-scrolling'),
          HIDE_AFTER_MS,
        ),
      );
    },
    {capture: true, passive: true},
  );
}
