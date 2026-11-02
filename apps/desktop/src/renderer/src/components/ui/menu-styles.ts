/**
 * One look for every floating list in the app: action menus, selects, search selects and settings pickers.
 * Change a dropdown's feel here, not in the component that uses it.
 */

/** The floating panel: rounded, outlined, lifted with a shadow. */
export const menuPopupClass =
  "max-h-(--available-height) min-w-44 max-w-80 origin-(--transform-origin) overflow-y-auto rounded-(--radius-card) border border-hairline bg-surface p-1 text-ink shadow-md outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95";

/** A row in the panel. Icons sit muted and turn ink when the row is highlighted. */
export const menuItemClass =
  "relative flex h-8 w-full cursor-default items-center gap-2.5 rounded-(--radius-xs) px-2 type-small text-ink outline-hidden select-none data-highlighted:bg-surface-card data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:text-muted-ink [&_svg:not([class*='size-'])]:size-3.5 data-highlighted:[&_svg]:text-ink";

/** Added to a row that destroys something, e.g. Forget or Delete. */
export const menuItemDangerClass =
  "text-danger data-highlighted:bg-error-soft [&_svg]:text-danger data-highlighted:[&_svg]:text-danger";

/** Room on the right for the check of a chosen row. */
export const menuCheckableClass = "pr-8";

/** The check on the right of a chosen row. */
export const menuCheckClass =
  "pointer-events-none absolute right-2 flex items-center justify-center [&_svg]:text-ink! [&_svg]:size-3.5";

export const menuLabelClass =
  "px-2 pt-1.5 pb-1 type-caption text-muted-ink select-none";

export const menuSeparatorClass = "mx-1.5 my-1 h-px bg-hairline-soft";

/** A group after the first, set off by a hairline. */
export const menuGroupClass =
  "not-first:mt-1 not-first:border-t not-first:border-hairline-soft not-first:pt-1";
