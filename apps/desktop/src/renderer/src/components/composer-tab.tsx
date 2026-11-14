import {cn} from '@/lib/utils';

/** A small button in a composer tab's row, e.g. Commit or Send now. */
export const TAB_ACTION =
  'inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-muted-ink transition-colors hover:bg-surface-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-50';

/** The filled variant of `TAB_ACTION`, for the row's main action. */
export const TAB_ACTION_PRIMARY =
  'bg-ink font-medium text-surface hover:bg-ink/85 hover:text-surface';

/** The outlined variant of `TAB_ACTION`, e.g. Review: for the actions beside the main one. */
export const TAB_ACTION_OUTLINE =
  'border border-hairline font-medium text-ink hover:text-ink';

/** A faint red variant of `TAB_ACTION`, only for an action that discards or breaks something. */
export const TAB_ACTION_DANGER =
  'bg-danger/15 font-medium text-danger hover:bg-danger/25 hover:text-danger';

/**
 * A strip above the composer, like the changes bar: a tab as wide as the composer, tucked under its top edge. The extra
 * bottom padding runs beneath whatever comes next, which covers it; the negative margin is that padding plus the composer
 * stack's 8px gap, so the gap doesn't show as extra space under the row. Same corner radius as the composer, so their
 * sides run on as one. Positioned, so a tab after it in the stack covers it the same way.
 */
export function ComposerTab({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'relative -mb-[26px] flex flex-col rounded-t-[16px] border border-hairline bg-surface pb-[18px] type-caption text-ink',
        className,
      )}
      {...props}
    />
  );
}
