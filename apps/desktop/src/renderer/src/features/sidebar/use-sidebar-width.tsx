import {useCallback, useEffect, useRef, useState} from 'react';
import type {PointerEvent as ReactPointerEvent} from 'react';

import {cn} from '@/lib/utils';

const WIDTH_KEY = 'rokura.sidebar.width';
/** The default width is also the narrowest: the sidebar's rows are laid out for it. */
export const SIDEBAR_MIN_WIDTH = 264;
export const SIDEBAR_MAX_WIDTH = 480;

const clamp = (w: number) =>
  Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, w)));

/** The sidebar's width, kept in localStorage, and whether the user is dragging it right now. */
export function useSidebarWidth() {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY));

    return Number.isFinite(saved) && saved > 0
      ? clamp(saved)
      : SIDEBAR_MIN_WIDTH;
  });

  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (resizing) return;
    if (width === SIDEBAR_MIN_WIDTH) localStorage.removeItem(WIDTH_KEY);
    else localStorage.setItem(WIDTH_KEY, String(width));
  }, [width, resizing]);

  return {
    width,
    resizing,
    setResizing,
    setWidth: useCallback((w: number) => setWidth(clamp(w)), []),
  };
}

/** A thin grab strip on the sidebar's right edge. Drag to resize; double-click to reset. */
export function SidebarResizeHandle({
  width,
  onWidth,
  onResizing,
}: {
  width: number;
  onWidth: (w: number) => void;
  onResizing: (resizing: boolean) => void;
}) {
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
    onWidth(start.current.w + e.clientX - start.current.x);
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
      aria-label="Resize sidebar"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onWidth(SIDEBAR_MIN_WIDTH)}
      tabIndex={0}
      onKeyDown={e => {
        const step = e.shiftKey ? 48 : 16;
        if (e.key === 'ArrowLeft') onWidth(width - step);
        else if (e.key === 'ArrowRight') onWidth(width + step);
        else return;
        e.preventDefault();
      }}
      className={cn(
        'absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize touch-none select-none',
        'after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-transparent after:transition-colors hover:after:bg-hairline active:after:bg-hairline',
      )}
    />
  );
}
