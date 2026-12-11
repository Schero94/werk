/**
 * What the user set on a tab from its right-click menu: pinned to the front of its strip, and a colour. Plain data
 * and pure functions over it, kept per thread like the tabs themselves.
 */

/** The colours a tab can be given, in the order the menu offers them. */
export const TAB_COLORS = [
  {id: 'blue', label: 'Blue', value: '#3b82f6'},
  {id: 'purple', label: 'Purple', value: '#a855f7'},
  {id: 'pink', label: 'Pink', value: '#ec4899'},
  {id: 'red', label: 'Red', value: '#ef4444'},
  {id: 'orange', label: 'Orange', value: '#f97316'},
  {id: 'yellow', label: 'Yellow', value: '#eab308'},
  {id: 'green', label: 'Green', value: '#22c55e'},
  {id: 'teal', label: 'Teal', value: '#14b8a6'},
  {id: 'grey', label: 'Grey', value: '#94a3b8'},
] as const;

export type TabColor = (typeof TAB_COLORS)[number]['id'];

/** A colour as CSS, or nothing for a tab without one. */
export const tabColorValue = (color: TabColor | undefined) =>
  TAB_COLORS.find(c => c.id === color)?.value;

export interface TabMark {
  /** The tab's id; the chat's is its id among a pane's tabs. */
  id: string;
  pinned?: boolean;
  color?: TabColor;
}

export const isTabMark = (v: unknown): v is TabMark => {
  if (typeof v !== 'object' || v === null) return false;
  const mark = v as Record<string, unknown>;

  return (
    typeof mark.id === 'string' &&
    (mark.pinned === undefined || typeof mark.pinned === 'boolean') &&
    (mark.color === undefined || TAB_COLORS.some(c => c.id === mark.color))
  );
};

/** The marks with one tab's changed. `color: null` takes its colour away; a tab left with nothing set is dropped. */
export function withMark(
  marks: readonly TabMark[],
  id: string,
  change: {pinned?: boolean; color?: TabColor | null},
): TabMark[] {
  const was = marks.find(m => m.id === id);
  const pinned = change.pinned ?? was?.pinned ?? false;
  const color = change.color === undefined ? was?.color : change.color;
  const others = marks.filter(m => m.id !== id);

  return pinned || color
    ? [...others, {id, ...(pinned && {pinned}), ...(color && {color})}]
    : others;
}

/** A strip's tabs with the pinned ones first, each kind in the order it had. */
export function pinnedFirst<T>(
  tabs: readonly T[],
  pinned: (tab: T) => boolean,
): T[] {
  return [...tabs.filter(pinned), ...tabs.filter(t => !pinned(t))];
}
