const LIMIT = 100;

/** The part of a location these steps read: the tab the view has in front, or null for the conversation. */
interface Place {
  view: {tab: string | null};
}

export interface Steps<L> {
  stack: L[];
  index: number;
}

/** What each pane of the thread area has in front (null for the conversation). */
export type InView = readonly (string | null)[];

const onTab = <L extends Place>(l: L, tab: string | null): L => ({
  ...l,
  view: {...l.view, tab},
});

/**
 * The history once the location on screen (as `visible` names it) has changed: it's added after the entry the user
 * was on, and what was ahead of that goes. Two moves between panes differ, told by what the panes had in front
 * before (`was`) and have now:
 * - A tab that was already in view, in front of another pane, with every pane still showing what it did, only took
 *   the focus. Nothing on screen moved, so no entry is added: the one the user is on is kept as the location is
 *   now, and Back leaves for the place before.
 * - A tab that came to the front of a pane took the place of that pane's tab, which need not be the one that had
 *   the focus (a pick in another pane's strip, a tab moved onto another pane). That's the tab the entry left is
 *   kept on, so Back brings it back where it was.
 */
export function arrive<L extends Place>(
  steps: Steps<L>,
  location: L,
  visible: (l: L) => string,
  was: InView,
  now: InView,
): Steps<L> {
  const {stack, index} = steps;
  let left = stack[index];
  if (left && visible(left) === visible(location)) return steps;

  if (left && visible(onTab(left, null)) === visible(onTab(location, null))) {
    const covered = was.filter(tab => !now.includes(tab));

    if (covered.length === 0 && was.includes(location.view.tab))
      return {stack: stack.map((l, i) => (i === index ? location : l)), index};

    if (covered.length === 1) left = onTab(left, covered[0]!);
  }

  const next = [...stack.slice(0, index), ...(left ? [left] : []), location];

  return {stack: next.slice(-LIMIT), index: Math.min(next.length, LIMIT) - 1};
}

/** DOM `MouseEvent.button` values for the mouse Back (3) and Forward (4) side buttons. */
export function mouseNavDirection(button: number): 'back' | 'forward' | null {
  if (button === 3) return 'back';
  if (button === 4) return 'forward';

  return null;
}
