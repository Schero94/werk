import {useCallback, useEffect, useRef, useState} from 'react';
import type {PointerEvent as ReactPointerEvent} from 'react';

import {cn} from '@/lib/utils';

const WIDTH_KEY = 'rokura.sidebar.width';
/** The default width is also the narrowest: the sidebar's rows are laid out for it. */
export const SIDEBAR_MIN_WIDTH = 264;
export const SIDEBAR_MAX_WIDTH = 480;

const clamp = (w: number, min: number, max: number) =>
  Math.round(Math.min(max, Math.max(min, w)));

/** The sidebar's width, kept in localStorage, and whether the user is dragging it right now. Another side panel passes its own key and limits. */
export function useSidebarWidth({
  key = WIDTH_KEY,
  min = SIDEBAR_MIN_WIDTH,
  max = SIDEBAR_MAX_WIDTH,
} = {}) {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(key));

    return Number.isFinite(saved) && saved > 0 ? clamp(saved, min, max) : min;
  });

  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (resizing) return;
    if (width === min) localStorage.removeItem(key);
    else localStorage.setItem(key, String(width));
  }, [width, resizing, key, min]);

  return {
    width,
    resizing,
    setResizing,
    setWidth: useCallback(
      (w: number) => setWidth(clamp(w, min, max)),
      [min, max],
    ),
  };
}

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
