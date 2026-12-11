import type {CSSProperties} from 'react';

import type {Rect} from './layout';

export const pct = (n: number) => `${n * 100}%`;

/** Where a pane sits in the thread area: its strip and what it shows together. */
export const paneStyle = (rect: Rect): CSSProperties => ({
  left: pct(rect.x),
  top: pct(rect.y),
  width: pct(rect.w),
  height: pct(rect.h),
});

/**
 * Where what a pane shows sits: its box, less the strip across its top. The area sets `--pane-strip` to the strip's
 * height while strips show. Tabs are placed by this rather than inside their pane's element, so moving one to
 * another pane moves its box and nothing remounts: a terminal keeps its screen, an editor its state.
 */
export const paneBodyStyle = (rect: Rect): CSSProperties => ({
  left: pct(rect.x),
  top: `calc(${pct(rect.y)} + var(--pane-strip, 0px))`,
  width: pct(rect.w),
  height: `calc(${pct(rect.h)} - var(--pane-strip, 0px))`,
});
