import {SettingsIcon} from '@/components/icons';

export const PROJECT_TABS = [
  {
    id: 'general',
    label: 'General',
    icon: SettingsIcon,
    blurb:
      "The workspace's name, and the folders n8n Loop can read and change.",
  },
] as const;

export type ProjectTabId = (typeof PROJECT_TABS)[number]['id'];
