import {MonitorIcon, MoonIcon, SunIcon} from 'lucide-react';
import {useSyncExternalStore} from 'react';

import {
  SettingsCard,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {
  getThemePreference,
  isThemePreference,
  setThemePreference,
  subscribeTheme,
} from '@/lib/theme';

const options = [
  {value: 'system', label: 'System', icon: <MonitorIcon size={12} />},
  {value: 'light', label: 'Light', icon: <SunIcon size={12} />},
  {value: 'dark', label: 'Dark', icon: <MoonIcon size={12} />},
];

export function EditorTab({blurb}: {blurb: string}) {
  const theme = useSyncExternalStore(subscribeTheme, getThemePreference);

  return (
    <>
      <SettingsHeader title="Editor" description={blurb} />
      <SettingsCard>
        <SettingsRow
          title="Theme"
          description="Choose a light or dark appearance. System follows your device settings."
        >
          <SettingsSelect
            aria-label="Editor theme"
            label={options.find(option => option.value === theme)?.label}
            value={theme}
            options={options}
            onValueChange={value => {
              if (isThemePreference(value)) setThemePreference(value);
            }}
          />
        </SettingsRow>
      </SettingsCard>
    </>
  );
}
