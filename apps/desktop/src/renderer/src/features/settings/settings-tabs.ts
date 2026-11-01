import {BookOpenIcon, PlugIcon} from 'lucide-react';

import {ShieldIcon, SparkIcon} from '@/components/icons';

export const SETTINGS_TABS = [
  {
    id: 'models',
    label: 'Models',
    icon: SparkIcon,
    blurb: 'Choose which models you can chat with, and how they connect.',
  },
  {
    id: 'agent',
    label: 'Agent',
    icon: ShieldIcon,
    blurb: 'Control how Roku works on your behalf.',
  },
  {
    id: 'mcp',
    label: 'MCP',
    icon: PlugIcon,
    blurb:
      'Connect MCP servers to give the agent more tools. Projects can add their own or turn these off.',
  },
  {
    id: 'skills',
    label: 'Skills',
    icon: BookOpenIcon,
    blurb:
      'Instructions for specific tasks, each a folder with a SKILL.md. These are the ones in your home folder.',
  },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];
