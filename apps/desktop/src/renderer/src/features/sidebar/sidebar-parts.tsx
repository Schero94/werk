import type {ComponentProps} from 'react';

import {Logo} from '@/components/logo';
import {ShareLogo} from '@/components/share-logo';
import {Button} from '@/components/ui/button';
import {useBranding} from '@/lib/branding';
import {cn} from '@/lib/utils';

/** The sidebar column. It keeps its width while the app's shell animates around it, and slides out when hidden. */
function SidebarFrame({className, ...props}: ComponentProps<'aside'>) {
  return (
    // The background shorthand also overrides the paper layers the mailchimp theme gives [data-chrome].
    <aside
      data-chrome="sidebar"
      className={cn(
        'flex h-full w-(--sidebar-width,250px) flex-col border-r border-hairline-soft [background:var(--color-canvas)] [transition:translate_var(--duration-sidebar)_var(--ease-sidebar),opacity_var(--duration-sidebar)_var(--ease-out)] group-data-[sidebar=hidden]/app:-translate-x-8 group-data-[sidebar=hidden]/app:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

/**
 * The app's logo and name, above the sidebar's content. The window controls live in the top bar.
 * The dev build can switch it to the old Roku bunny for sharing (see `lib/branding`).
 */
function SidebarTop({className, ...props}: ComponentProps<'div'>) {
  const share = useBranding() === 'share';

  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-2 px-4 pt-4 pb-6 select-none',
        className,
      )}
      {...props}
    >
      {share ? <ShareLogo size={28} /> : <Logo size={28} />}
      <span className="truncate type-body font-semibold text-ink">
        {share ? 'Roku' : 'Loop'}
      </span>
    </div>
  );
}

/** A full-width row for an app-level action: new project, settings, a settings tab. */
function SidebarNav({
  active,
  className,
  ...props
}: ComponentProps<typeof Button> & {active?: boolean}) {
  return (
    <Button
      variant="ghost"
      className={cn(
        'flex h-[30px] w-full cursor-pointer justify-start gap-2 rounded-(--radius-sm) border-0 px-2 text-left type-small font-medium text-body-strong transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink aria-expanded:bg-transparent aria-expanded:text-body-strong [&_svg]:text-muted-ink hover:[&_svg]:text-ink',
        active &&
          'selected bg-selected text-ink hover:bg-selected hover:text-ink [&_svg]:text-ink hover:[&_svg]:text-ink',
        className,
      )}
      {...props}
    />
  );
}

/** A small icon button: hide sidebar, new project, and the row actions. */
function SidebarAction({className, ...props}: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn(
        'cursor-pointer rounded-(--radius-xs) border-0 text-muted-ink hover:bg-hairline-soft hover:text-ink aria-expanded:bg-transparent aria-expanded:text-muted-ink',
        className,
      )}
      {...props}
    />
  );
}

function SidebarScroll({className, ...props}: ComponentProps<'nav'>) {
  return (
    <nav
      className={cn('flex-1 overflow-y-auto px-2 pb-4', className)}
      {...props}
    />
  );
}

function SidebarSection({className, ...props}: ComponentProps<'h2'>) {
  return (
    <h2
      className={cn(
        'mt-3 mb-1 px-2 type-caption font-medium uppercase tracking-wide text-muted-soft',
        className,
      )}
      {...props}
    />
  );
}

/**
 * A project or thread row. Its actions show on hover or focus, over the timestamp. A `header` row (a project, branch or
 * worktree) is never filled, so a fill always means a thread: the selected one, or the one under the pointer.
 */
function SidebarRow({
  active,
  header,
  className,
  ...props
}: ComponentProps<'div'> & {active?: boolean; header?: boolean}) {
  return (
    <div
      data-active={active || undefined}
      className={cn(
        'group/row relative flex h-[30px] items-center rounded-(--radius-sm) text-body-strong transition-[background-color] duration-(--duration-fast) ease-(--ease-out)',
        !header &&
          'hover:bg-floor-hover has-data-popup-open:bg-floor-hover data-active:has-data-popup-open:bg-selected',
        active && 'selected bg-selected text-ink hover:bg-selected',
        className,
      )}
      {...props}
    />
  );
}

function SidebarRowMain({className, ...props}: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        'flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 text-left type-small',
        className,
      )}
      {...props}
    />
  );
}

/**
 * A row's actions. On a `header` row, which has no fill, they fade into the sidebar's background instead. `inline` ones
 * take their place in the row instead of covering its end, so a thread's status mark or age after them stays in view.
 */
function SidebarRowActions({
  header,
  inline,
  className,
  ...props
}: ComponentProps<'span'> & {header?: boolean; inline?: boolean}) {
  return (
    // Hover, keyboard focus or an open menu shows them; a click doesn't, so a thread just opened doesn't keep its
    // actions up. Out of sight they're visually hidden rather than display:none, so they stay focusable: Tab blurs the
    // row before it focuses the row's first action, and in that instant nothing in the row has focus, so an action
    // hidden then can't take focus and it fell to the page instead.
    <span className="sr-only flex shrink-0 group-hover/row:not-sr-only group-has-[:focus-visible]/row:not-sr-only has-data-popup-open:not-sr-only">
      {inline ? (
        <span
          className={cn('mr-1 flex items-center gap-px', className)}
          {...props}
        />
      ) : (
        <OverlayActions header={header} className={className} {...props} />
      )}
    </span>
  );
}

function OverlayActions({
  header,
  className,
  ...props
}: ComponentProps<'span'> & {header?: boolean}) {
  return (
    <span
      className={cn(
        'absolute inset-y-0 right-1 flex items-center gap-px pl-3',
        // Leave room for the row's indicator dot on the right so it stays visible and clickable on hover: its 16px
        // slot and the row's 8px padding, plus 4px so 8px lies between the dot and the last action's box.
        'group-has-[[data-need]]/row:right-7',
        header
          ? 'bg-[linear-gradient(to_right,transparent,var(--color-canvas)_10px)] [&_svg]:text-muted-ink'
          : 'bg-[linear-gradient(to_right,transparent,var(--color-floor-hover)_10px),linear-gradient(to_right,transparent,var(--color-canvas)_10px)]',
        // The selected fill is see-through in some themes, so the fade lays it over the sidebar's own colour; on its
        // own, the title would show through under the actions.
        'group-data-active/row:bg-[linear-gradient(to_right,transparent,var(--color-surface)_10px),linear-gradient(to_right,transparent,var(--color-canvas)_10px)]',
        className,
      )}
      {...props}
    />
  );
}

function SidebarLabel({className, ...props}: ComponentProps<'span'>) {
  return (
    <span className={cn('min-w-0 flex-1 truncate', className)} {...props} />
  );
}

function SidebarMeta({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      className={cn(
        'shrink-0 type-caption font-normal text-muted-soft tabular-nums',
        className,
      )}
      {...props}
    />
  );
}

export {
  SidebarAction,
  SidebarFrame,
  SidebarLabel,
  SidebarMeta,
  SidebarNav,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
};
