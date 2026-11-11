import {MessagesSquareIcon, PlugIcon} from 'lucide-react';

import {SettingsIcon} from '@/components/icons';

export const PROJECT_TABS = [
  {
    id: 'threads',
    label: 'Threads',
    icon: MessagesSquareIcon,
    blurb: 'Every thread in this project, most recently updated first.',
  },
  {
    id: 'general',
    label: 'General',
    icon: SettingsIcon,
    blurb: "The project's name, and the folders n8n Loop can read and change.",
  },
  {
    id: 'mcp',
    label: 'MCP servers',
    icon: PlugIcon,
    blurb:
      "Servers for this project's threads. Ones from n8n Loop's settings can be turned off here.",
  },
] as const;

export type ProjectTabId = (typeof PROJECT_TABS)[number]['id'];
