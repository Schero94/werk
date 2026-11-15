import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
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

/** A faint red hover for `TabIconAction`, for an action that stops or discards something. */
export const TAB_ICON_ACTION_DANGER =
  'hover:border-danger/40 hover:bg-danger/15 hover:text-danger';

/**
 * The last of a row's icon actions, wide enough for a count (Push 16), and the same width in every tab, so the actions
 * of stacked tabs line up in columns.
 */
export const TAB_ICON_ACTION_LAST = 'min-w-12 px-1.5';

/**
 * A small bordered icon button in a composer tab's row, like the composer's approval and network chips, named by its
 * tooltip. Every action in the job and changes bars uses it, so they share one shape.
 */
export function TabIconAction({
  label,
  className,
  children,
  ...props
}: React.ComponentProps<'button'> & {label: string}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(
              'inline-flex h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border border-hairline bg-surface text-muted-ink transition-colors duration-(--duration-fast)',
              'hover:border-hairline-strong/40 hover:bg-surface-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-50',
              className,
            )}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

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
