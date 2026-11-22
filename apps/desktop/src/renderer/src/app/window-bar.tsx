import type {ComponentProps, ReactNode} from 'react';

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  SidebarIcon,
} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {cn} from '@/lib/utils';

/**
 * The draggable bar across the top of the window: the macOS window controls, the sidebar toggle, back and forward
 * between opened threads, then the breadcrumb (`children`), and on the right the right panel's tabs and toggle.
 */
export function WindowBar({
  sidebarOpen,
  onToggleSidebar,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  panelOpen,
  onTogglePanel,
  panelTabs,
  panelNeed,
  children,
}: {
  sidebarOpen: boolean;
  /** Absent when the page has no sidebar, e.g. Bots. */
  onToggleSidebar?: (() => void) | undefined;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  panelOpen: boolean;
  /** Absent when the page has no right panel. */
  onTogglePanel?: () => void;
  /** The open panel's tabs, drawn above it. */
  panelTabs?: ReactNode;
  /**
   * The dot of the most urgent other thread needing you (waiting, interrupted, or finished and unread), and how many
   * do. With the panel closed its toggle wears the dot, so the Threads tab's signal isn't hidden with it.
   */
  panelNeed?: {count: number; dot: string} | null;
  /** Where you are: the breadcrumb and the thread's tabs. */
  children?: ReactNode;
}) {
  const need =
    !panelOpen && onTogglePanel && panelNeed?.count ? panelNeed : null;

  const toggleLabel = panelOpen
    ? 'Hide right panel'
    : need
      ? `Show right panel, ${need.count} ${need.count === 1 ? 'thread needs' : 'threads need'} you`
      : 'Show right panel';

  return (
    // The background shorthand also overrides the paper layers the mailchimp theme gives [data-chrome].
    <header
      data-chrome="bar"
      className="flex h-10 shrink-0 items-center gap-0.5 pr-2 select-none [background:var(--color-floor)] [-webkit-app-region:drag] [&_:is(button,input,[role=tab])]:[-webkit-app-region:no-drag]"
    >
      {/* As wide as the rail (w-14) and the sidebar together, so the breadcrumb lines up with the page and follows the
          sidebar as it's resized. With the sidebar hidden it shrinks to fit its buttons, sliding along with the sidebar. */}
      <div className="flex h-full w-[calc(3.5rem+var(--sidebar-width))] shrink-0 items-center gap-0.5 overflow-hidden pl-2 transition-[width] duration-(--duration-sidebar) ease-(--ease-sidebar) group-data-[resizing]/app:transition-none group-data-[sidebar=hidden]/app:w-[108px] darwin:pl-[84px] darwin:group-data-[sidebar=hidden]/app:w-[184px]">
        <BarButton
          onClick={onToggleSidebar}
          disabled={!onToggleSidebar}
          title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          aria-pressed={sidebarOpen}
        >
          <SidebarIcon size={15} />
        </BarButton>
        <BarButton
          onClick={onBack}
          disabled={!canGoBack}
          title="Back"
          aria-label="Back"
        >
          <ChevronLeftIcon size={15} />
        </BarButton>
        <BarButton
          onClick={onForward}
          disabled={!canGoForward}
          title="Forward"
          aria-label="Forward"
        >
          <ChevronRightIcon size={15} />
        </BarButton>
      </div>
      <div className="flex min-w-0 flex-1 items-center pl-2">{children}</div>
      {/* Over the open right panel, as wide as it and continuing its edge line: its tabs on the left, the toggle in
          the corner. */}
      <div
        className={cn(
          'flex h-full shrink-0 items-center justify-between',
          panelOpen &&
            'ml-1 w-(--panel-width) border-l border-hairline-soft pl-1',
        )}
      >
        {panelOpen && panelTabs}
        <BarButton
          onClick={onTogglePanel}
          disabled={!onTogglePanel}
          title={toggleLabel}
          aria-label={toggleLabel}
          aria-pressed={panelOpen}
        >
          {/* As on the Threads tab: the dot sits in a notch cut from the icon. The icon is mirrored, so the mask is
              drawn at the top left to land top right. */}
          <span className="relative flex">
            <SidebarIcon
              size={15}
              className={cn(
                '-scale-x-100',
                need &&
                  '[mask-image:radial-gradient(circle_at_1px_1px,transparent_6px,black_6.5px)]',
              )}
            />
            {need && (
              <span className={cn('absolute -top-0.5 -right-0.5', need.dot)} />
            )}
          </span>
        </BarButton>
      </div>
    </header>
  );
}

function BarButton({className, ...props}: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(
        'text-muted-ink hover:bg-floor-hover hover:text-ink',
        className,
      )}
      {...props}
    />
  );
}
