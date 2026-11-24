import type {FeatureFlagId} from '@n8n-loop/protocol';

/**
 * The Settings tabs to offer, in the sidebar, the palette and the page itself: one behind a feature flag shows only
 * while that flag is on.
 */
export function shownTabs<T extends {id: string}>(
  tabs: readonly T[],
  on: (flag: FeatureFlagId) => boolean,
): T[] {
  return tabs.filter(t => !('flag' in t) || on(t.flag as FeatureFlagId));
}

/**
 * The tab to open: the saved one while it's offered, else `fallback`. A tab whose flag is off (e.g. Cloud, opened from
 * an old error) opens Feature flags instead, where it's turned on.
 */
export function tabToOpen<Id extends string>(
  saved: Id,
  shown: readonly {id: string}[],
  fallback: Id,
): Id {
  return shown.some(t => t.id === saved) ? saved : fallback;
}
