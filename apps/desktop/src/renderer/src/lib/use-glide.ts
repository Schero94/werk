import {type RefObject, useLayoutEffect, useRef} from 'react';

const DURATION = 280;
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * Slides a list's rows to their new places when its order changes, instead of letting them jump: a thread that gets
 * a new message glides up to the top and the rows it passes move down to make room. `ids` names the list's children
 * in order, one per element. Rows that weren't shown before (first render, Show more) appear in place; with reduced
 * motion on, nothing moves.
 */
export function useGlide(
  list: RefObject<HTMLElement | null>,
  ids: readonly string[],
): void {
  const tops = useRef(new Map<string, number>());
  const key = ids.join('\n');

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const rows = [...el.children] as HTMLElement[];
    const before = tops.current;
    const after = new Map<string, number>();
    // offsetTop ignores transforms, so a row still sliding reports where it's going, not where it is drawn.
    rows.forEach((row, i) => {
      const id = ids[i];
      if (id !== undefined) after.set(id, row.offsetTop);
    });

    tops.current = after;

    if (
      before.size === 0 ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;

    rows.forEach((row, i) => {
      const id = ids[i];
      const from = id === undefined ? undefined : before.get(id);
      const to = id === undefined ? undefined : after.get(id);
      if (from === undefined || to === undefined || from === to) return;
      // A row still sliding from the last move starts from where it is drawn, so a second move mid-glide doesn't
      // jump: the rest of its slide carries over.
      const drawn = row.getBoundingClientRect().top;
      row.getAnimations().forEach(a => a.cancel());
      const sliding = drawn - row.getBoundingClientRect().top;
      row.animate(
        [
          {transform: `translateY(${from - to + sliding}px)`},
          {transform: 'none'},
        ],
        {duration: DURATION, easing: EASING},
      );
    });
    // `key` stands for `ids`: the effect runs when the order changes, not on every new array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, list]);
}
