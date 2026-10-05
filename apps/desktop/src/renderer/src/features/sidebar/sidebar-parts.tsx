import type { ComponentProps } from "react";
import { Mascot } from "@/components/mascot";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The sidebar column. It keeps its width while the app's shell animates around it, and slides out when hidden. */
function SidebarFrame({ className, ...props }: ComponentProps<"aside">) {
  return (
    // The background shorthand also overrides the paper layers the mailchimp theme gives [data-chrome].
    <aside
      data-chrome="sidebar"
      className={cn(
        "flex h-full w-[264px] flex-col border-r border-hairline-soft [background:var(--color-canvas)] [transition:translate_var(--duration-sidebar)_var(--ease-sidebar),opacity_var(--duration-sidebar)_var(--ease-out)] group-data-[sidebar=hidden]/app:-translate-x-8 group-data-[sidebar=hidden]/app:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

/**
 * The draggable strip level with the title bar, then the app's logo and name on their own row below it,
 * so they line up with the sidebar's content instead of crowding the macOS window controls.
 */
function SidebarTop({ className, ...props }: ComponentProps<"div">) {
  return (
    <>
      {/* Leaves room for the macOS window controls. */}
      <div
        className={cn(
          "flex h-[52px] shrink-0 items-center justify-end pr-2 pl-4 [-webkit-app-region:drag] darwin:pl-[84px] [&_button]:[-webkit-app-region:no-drag]",
          className,
        )}
        {...props}
      />
      <div className="flex shrink-0 items-center gap-2 px-4 pb-6 select-none [-webkit-app-region:drag]">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-(--radius-sm) bg-accent-3">
          <Mascot size={20} animated={false} />
        </span>
        <span className="truncate type-body font-semibold text-ink">Rokura</span>
      </div>
    </>
  );
}

/** A full-width row for an app-level action: new project, settings, a settings tab. */
function SidebarNav({ active, className, ...props }: ComponentProps<typeof Button> & { active?: boolean }) {
  return (
    <Button
      variant="ghost"
      className={cn(
        "flex w-full cursor-pointer justify-start gap-2 rounded-(--radius-sm) border-0 px-2 text-left type-small font-medium text-body-strong transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-card hover:text-ink aria-expanded:bg-transparent aria-expanded:text-body-strong [&_svg]:text-muted-ink hover:[&_svg]:text-ink",
        active && "bg-surface text-ink hover:bg-surface [&_svg]:text-ink",
        className,
      )}
      {...props}
    />
  );
}

/** A small icon button: hide sidebar, new project, and the row actions. */
function SidebarAction({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn(
        "cursor-pointer rounded-(--radius-xs) border-0 text-muted-ink hover:bg-hairline-soft hover:text-ink aria-expanded:bg-transparent aria-expanded:text-muted-ink",
        className,
      )}
      {...props}
    />
  );
}

function SidebarScroll({ className, ...props }: ComponentProps<"nav">) {
  return <nav className={cn("flex-1 overflow-y-auto px-2 pb-4", className)} {...props} />;
}

function SidebarSection({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("mt-3 mb-1 px-2 type-caption font-medium text-muted-soft", className)} {...props} />;
}

/** A project or thread row. Its actions show on hover or focus, over the timestamp. */
function SidebarRow({ active, className, ...props }: ComponentProps<"div"> & { active?: boolean }) {
  return (
    <div
      data-active={active || undefined}
      className={cn(
        "group/row relative flex h-[30px] items-center rounded-(--radius-sm) text-body-strong transition-[background-color] duration-(--duration-fast) ease-(--ease-out)",
        "hover:bg-surface-card has-data-popup-open:bg-surface-card data-active:has-data-popup-open:bg-surface",
        active && "bg-surface text-ink shadow-(--shadow-sm) hover:bg-surface",
        className,
      )}
      {...props}
    />
  );
}

function SidebarRowMain({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-2 text-left type-small",
        className,
      )}
      {...props}
    />
  );
}

function SidebarRowActions({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "absolute inset-y-0 right-1 hidden items-center gap-px bg-[linear-gradient(to_right,transparent,var(--color-surface-card)_10px)] pl-3",
        "group-focus-within/row:flex group-hover/row:flex has-data-popup-open:flex",
        "group-data-active/row:bg-[linear-gradient(to_right,transparent,var(--color-surface)_10px)]",
        className,
      )}
      {...props}
    />
  );
}

function SidebarLabel({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("min-w-0 flex-1 truncate", className)} {...props} />;
}

function SidebarMeta({ className, ...props }: ComponentProps<"span">) {
  return (
    <span className={cn("shrink-0 type-caption font-normal text-muted-soft tabular-nums", className)} {...props} />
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
