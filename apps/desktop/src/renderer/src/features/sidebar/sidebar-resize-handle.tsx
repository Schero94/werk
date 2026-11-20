import {useRef} from 'react';
import type {PointerEvent as ReactPointerEvent} from 'react';

import {cn} from '@/lib/utils';

import {SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH} from './use-sidebar-width';

/** A thin grab strip on the sidebar's right edge, or on a right-hand panel's left edge. Drag to resize; double-click to reset. */
export function SidebarResizeHandle({
  width,
  onWidth,
  onResizing,
  edge = 'right',
  min = SIDEBAR_MIN_WIDTH,
  max = SIDEBAR_MAX_WIDTH,
  label = 'Resize sidebar',
}: {
  width: number;
  onWidth: (w: number) => void;
  onResizing: (resizing: boolean) => void;
  /** The edge it sits on: dragging it outward widens. */
  edge?: 'left' | 'right';
  min?: number;
  max?: number;
  label?: string;
}) {
  // Moving right widens a panel grabbed by its right edge, and narrows one grabbed by its left.
  const dir = edge === 'right' ? 1 : -1;
  const start = useRef<{x: number; w: number} | null>(null);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = {x: e.clientX, w: width};
    onResizing(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    onWidth(start.current.w + dir * (e.clientX - start.current.x));
  };

  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    start.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    onResizing(false);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onWidth(min)}
      tabIndex={0}
      onKeyDown={e => {
        const step = e.shiftKey ? 48 : 16;
        if (e.key === 'ArrowLeft') onWidth(width - dir * step);
        else if (e.key === 'ArrowRight') onWidth(width + dir * step);
        else return;
        e.preventDefault();
      }}
      className={cn(
        'absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none select-none',
        'after:absolute after:inset-y-0 after:w-px after:bg-transparent after:transition-colors hover:after:bg-hairline active:after:bg-hairline',
        edge === 'right' ? 'right-0 after:right-0' : 'left-0 after:left-0',
      )}
    />
  );
}
