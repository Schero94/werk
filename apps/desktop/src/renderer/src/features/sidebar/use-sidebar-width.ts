import {useCallback, useEffect, useState} from 'react';

const WIDTH_KEY = 'rokura.sidebar.width';
/** The default width is also the narrowest: the sidebar's rows are laid out for it. The right-hand panel shares these limits, so both sides match. */
export const SIDEBAR_MIN_WIDTH = 250;
export const SIDEBAR_MAX_WIDTH = 640;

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
