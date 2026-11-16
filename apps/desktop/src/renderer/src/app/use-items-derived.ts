import {useRef} from 'react';

import type {Item} from '@/features/transcript';

/**
 * `derive` of the transcript items it reads, worked out again only when one of those changed. The transcript changes
 * with every streamed token and every tool event, while what a whole-thread scan like the edited files or the artifacts
 * depends on changes far less often; the same result is returned meanwhile, so what shows it doesn't re-render either.
 */
export function useItemsDerived<T>(
  items: Item[],
  reads: (item: Item) => boolean,
  derive: (items: Item[]) => T,
): T {
  const last = useRef<{read: Item[]; value: T} | null>(null);
  const prev = last.current;
  if (prev && readsSame(items, reads, prev.read)) return prev.value;

  const read = items.filter(reads);
  const value = derive(read);
  last.current = {read, value};

  return value;
}

/** Whether the items `reads` keeps are `read`, the same objects in order: checked without building the list again. */
export function readsSame(
  items: Item[],
  reads: (item: Item) => boolean,
  read: Item[],
): boolean {
  let n = 0;

  for (const item of items) {
    if (!reads(item)) continue;
    if (read[n] !== item) return false;
    n++;
  }

  return n === read.length;
}
