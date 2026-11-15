/**
 * Setup's buttons, in the changes bar's style (Commit and Review): the step's main action filled with the ink
 * colour, every other action outlined. Passed to `Button` as `className`.
 */
export const PRIMARY_ACTION =
  'bg-ink font-medium text-surface hover:bg-ink/85 hover:text-surface';

/** A way out rather than a step forward, e.g. Skip: just text. */
export const TEXT_ACTION =
  'bg-transparent px-0 text-xs font-normal text-muted-ink hover:bg-transparent hover:text-ink dark:hover:bg-transparent';

export const OUTLINE_ACTION =
  'border-hairline bg-transparent font-medium text-ink hover:bg-surface-soft hover:text-ink dark:hover:bg-surface-soft';
