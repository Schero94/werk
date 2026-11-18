import {
  CloudIcon,
  DownloadIcon,
  FlaskConicalIcon,
  MonitorIcon,
  PlugIcon,
} from 'lucide-react';

import {ShieldIcon, SparkIcon} from '@/components/icons';

export const SETTINGS_TABS = [
  {
    id: 'editor',
    label: 'Editor',
    icon: MonitorIcon,
    blurb: 'Set how n8n Loop looks and reads on this device.',
  },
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
    blurb: 'Control how n8n Loop works on your behalf.',
  },
  {
    id: 'mcp',
    label: 'MCP',
    icon: PlugIcon,
    blurb:
      'Connect MCP servers to give the agent more tools. Projects can add their own or turn these off.',
  },
  {
    id: 'cloud',
    label: 'Cloud',
    icon: CloudIcon,
    blurb:
      'Run threads in cloud sandboxes, each with its own copy of the code.',
  },
  {
    id: 'updates',
    label: 'Updates',
    icon: DownloadIcon,
    blurb: 'New versions download in the background and install on restart.',
  },
  {
    id: 'flags',
    label: 'Feature flags',
    icon: FlaskConicalIcon,
    blurb: 'Features still being built. They are off until you turn them on.',
  },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];
