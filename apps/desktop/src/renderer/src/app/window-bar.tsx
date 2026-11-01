import type {ComponentProps, ReactNode} from 'react';

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ComposeIcon,
  SidebarIcon,
} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {cn} from '@/lib/utils';

/**
 * The draggable bar across the top of the window: the macOS window controls, the sidebar toggle, back and forward
 * between opened threads, then the breadcrumb (`children`), and a new thread on the right.
 */
export function WindowBar({
  sidebarOpen,
  onToggleSidebar,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onNewThread,
  children,
}: {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  /** Absent when there is no project to start a thread in. */
  onNewThread?: () => void;
  /** Where you are: the breadcrumb and the thread's tabs. */
  children?: ReactNode;
}) {
  return (
    // The background shorthand also overrides the paper layers the mailchimp theme gives [data-chrome].
    <header
      data-chrome="bar"
      className="flex h-10 shrink-0 items-center gap-0.5 pr-2 select-none [background:var(--color-floor)] [-webkit-app-region:drag] [&_:is(button,input,[role=tab])]:[-webkit-app-region:no-drag]"
    >
      {/* As wide as the rail and the sidebar together, so the breadcrumb lines up with the page. With the sidebar
          hidden it shrinks to fit its buttons, sliding along with the sidebar. */}
      <div className="flex h-full w-[320px] shrink-0 items-center gap-0.5 overflow-hidden pl-2 transition-[width] duration-(--duration-sidebar) ease-(--ease-sidebar) group-data-[sidebar=hidden]/app:w-[108px] darwin:pl-[84px] darwin:group-data-[sidebar=hidden]/app:w-[184px]">
        <BarButton
          onClick={onToggleSidebar}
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
      <BarButton
        onClick={onNewThread}
        disabled={!onNewThread}
        title="New thread"
        aria-label="New thread"
      >
        <ComposeIcon size={15} />
      </BarButton>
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
