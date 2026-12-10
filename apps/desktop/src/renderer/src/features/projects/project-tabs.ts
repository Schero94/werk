import {Columns3Icon} from 'lucide-react';

import {SettingsIcon} from '@/components/icons';
import {type FeatureFlagId, useFeatureFlags} from '@/features/feature-flags';

export const PROJECT_TABS = [
  {
    id: 'board',
    label: 'Board',
    icon: Columns3Icon,
    blurb: 'Threads moving through stages in their own worktrees.',
    flag: 'board' satisfies FeatureFlagId,
  },
  {
    id: 'general',
    label: 'General',
    icon: SettingsIcon,
    blurb:
      "The workspace's name, and the folders n8n Loop can read and change.",
  },
] as const;

export type ProjectTabId = (typeof PROJECT_TABS)[number]['id'];

/** The workspace tabs to offer now: those behind a feature flag that's off are left out. */
export function useProjectTabs(): (typeof PROJECT_TABS)[number][] {
  const flags = useFeatureFlags();

  return PROJECT_TABS.filter(t => !('flag' in t) || flags.enabled(t.flag));
}
