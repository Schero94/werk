import {
  CloudIcon,
  DownloadIcon,
  FlaskConicalIcon,
  MonitorIcon,
  PlugIcon,
} from 'lucide-react';

import {ShieldIcon, SparkIcon} from '@/components/icons';
import {type FeatureFlagId, useFeatureFlags} from '@/features/feature-flags';

import {shownTabs} from './shown-tabs';

/**
 * Each tab of Settings; `keywords` are the words someone might type in the palette (Cmd+K) to find it. A tab with a
 * `flag` only shows while that feature flag is on.
 */
export const SETTINGS_TABS = [
  {
    id: 'editor',
    label: 'Editor',
    icon: MonitorIcon,
    blurb: 'Set how n8n Loop looks and reads on this device.',
    keywords: 'appearance theme dark mode light working status words',
  },
  {
    id: 'models',
    label: 'Models',
    icon: SparkIcon,
    blurb: 'Choose which models you can chat with, and how they connect.',
    keywords:
      'api key provider anthropic openai claude gpt openrouter ollama reasoning effort context window',
  },
  {
    id: 'agent',
    label: 'Agent',
    icon: ShieldIcon,
    blurb: 'Control how n8n Loop works on your behalf.',
    keywords:
      'approval approve ask first auto permissions sandbox seatbelt network access worktrees subagents steps time limit',
  },
  {
    id: 'mcp',
    label: 'MCP',
    icon: PlugIcon,
    blurb:
      'Connect MCP servers to give the agent more tools. Workspaces can add their own or turn these off.',
    keywords:
      'connect connections integrations tools servers slack notion linear github sentry jira google drive',
  },
  {
    id: 'cloud',
    label: 'Cloud',
    icon: CloudIcon,
    blurb:
      'Run threads in cloud sandboxes, each with its own copy of the code.',
    keywords: 'sandbox remote api key git token',
    flag: 'cloud' satisfies FeatureFlagId,
  },
  {
    id: 'updates',
    label: 'Updates',
    icon: DownloadIcon,
    blurb: 'New versions download in the background and install on restart.',
    keywords: 'version upgrade release install restart',
  },
  {
    id: 'flags',
    label: 'Feature flags',
    icon: FlaskConicalIcon,
    blurb: 'Features still being built. They are off until you turn them on.',
    keywords: 'experimental beta labs',
  },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

/** The tabs to offer now: those behind a feature flag that's off are left out. */
export function useSettingsTabs(): (typeof SETTINGS_TABS)[number][] {
  const flags = useFeatureFlags();

  return shownTabs(SETTINGS_TABS, flags.enabled);
}
