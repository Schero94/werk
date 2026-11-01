import {BookOpenIcon, MessagesSquareIcon, PlugIcon} from 'lucide-react';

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
    blurb: "The project's name, and the folders Roku can read and change.",
  },
  {
    id: 'mcp',
    label: 'MCP servers',
    icon: PlugIcon,
    blurb:
      "Servers for this project's threads. Ones from Roku's settings can be turned off here.",
  },
  {
    id: 'skills',
    label: 'Skills',
    icon: BookOpenIcon,
    blurb:
      'Instructions for specific tasks, each a folder with a SKILL.md, found in this project and your home folder.',
  },
] as const;

export type ProjectTabId = (typeof PROJECT_TABS)[number]['id'];
