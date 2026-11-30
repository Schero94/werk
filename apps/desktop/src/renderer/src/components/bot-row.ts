/**
 * A bot's conversation lines up on one edge: its bubbles and cards start where the composer's box does, and the bot's
 * face hangs in the margin to their left (22px with a 10px gap: 2rem).
 *
 * The transcript's column and the composer's dock pad their sides by `--gutter` (1.5rem unless set). Where the window
 * leaves room beside the column (the `chat` container, wide enough that the margin outside it holds the face) that's
 * enough; in a narrow one BOT_GUTTER widens both alike, so the face still fits and the edges still match.
 */
export const BOT_ROW =
  'flex max-w-[calc(80%+2rem)] max-md:max-w-[calc(92%+1.75rem)] -ml-8 max-md:-ml-7 items-start gap-2.5 max-md:gap-2 self-start';

/** The column's side padding in a bot's conversation: room for the hanging face when the window is narrow. */
export const BOT_GUTTER =
  '[--gutter:3rem] @min-[880px]/chat:[--gutter:1.5rem] max-md:pl-10 max-md:pr-3.5';

/** Side padding of the transcript's column and the composer's dock, so the two always line up. */
export const COLUMN_GUTTER = 'px-[var(--gutter,1.5rem)] max-md:px-3.5';
