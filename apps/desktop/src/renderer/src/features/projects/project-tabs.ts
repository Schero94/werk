import {Columns3Icon} from 'lucide-react';

import {SettingsIcon} from '@/components/icons';

export const PROJECT_TABS = [
  {
    id: 'board',
    label: 'Board',
    icon: Columns3Icon,
    blurb: 'Threads moving through stages in their own worktrees.',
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
