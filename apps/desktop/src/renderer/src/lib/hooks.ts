import {useRef} from 'react';

/**
 * A ref that always holds this render's value, for listeners and timers set up once that must call the newest
 * callback or read the newest state without re-subscribing.
 */
export function useLatest<T>(value: T): {readonly current: T} {
  const ref = useRef(value);
  ref.current = value;

  return ref;
}
