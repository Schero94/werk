import {useEffect, useState} from 'react';

/** Anything narrower than a tablet (<768px) uses the dedicated mobile shell. */
const MOBILE_QUERY = '(max-width: 767px)';

const matchesMobile = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia(MOBILE_QUERY).matches;

/** True when the viewport is narrower than 768px (phone / compact web). */
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(matchesMobile);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    )
      return;
    const mql = window.matchMedia(MOBILE_QUERY);
    setMobile(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setMobile(e.matches);
    mql.addEventListener('change', onChange);

    return () => mql.removeEventListener('change', onChange);
  }, []);

  return mobile;
}
