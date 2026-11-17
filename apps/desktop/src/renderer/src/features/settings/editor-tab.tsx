import {
  MonitorIcon,
  MoonIcon,
  PartyPopperIcon,
  SunIcon,
  TypeIcon,
} from 'lucide-react';
import {useSyncExternalStore} from 'react';

import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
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
import {
  isWorkingWords,
  setWorkingWords,
  useWorkingWords,
} from '@/lib/working-words';

const options = [
  {value: 'system', label: 'System', icon: <MonitorIcon size={12} />},
  {value: 'light', label: 'Light', icon: <SunIcon size={12} />},
  {value: 'dark', label: 'Dark', icon: <MoonIcon size={12} />},
];

const wordOptions = [
  {
    value: 'plain',
    label: 'Plain',
    description: 'Shows “Thinking…” while the agent works.',
    icon: <TypeIcon size={12} />,
  },
  {
    value: 'playful',
    label: 'n8n flavoured',
    description:
      'Rotates n8n puns like “Bribing the IF…” and “Code node cooking…”.',
    icon: <PartyPopperIcon size={12} />,
  },
];

export function EditorTab({blurb}: {blurb: string}) {
  const theme = useSyncExternalStore(subscribeTheme, getThemePreference);
  const words = useWorkingWords();
  const chosenWords = wordOptions.find(option => option.value === words);

  return (
    <>
      <SettingsHeader title="Editor" description={blurb} />

      <SettingsGroup>
        <SettingsGroupHead>
          <div className="flex flex-col gap-0.5">
            <SettingsGroupTitle>Appearance</SettingsGroupTitle>
            <SettingsGroupHint>
              How the app's windows and panels look.
            </SettingsGroupHint>
          </div>
        </SettingsGroupHead>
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
      </SettingsGroup>

      <SettingsGroup>
        <SettingsGroupHead>
          <div className="flex flex-col gap-0.5">
            <SettingsGroupTitle>Transcript</SettingsGroupTitle>
            <SettingsGroupHint>
              What a thread shows while the agent is working.
            </SettingsGroupHint>
          </div>
        </SettingsGroupHead>
        <SettingsCard>
          <SettingsRow
            title="Working status"
            description={
              chosenWords?.description ??
              'What the transcript says while the agent works.'
            }
          >
            <SettingsSelect
              aria-label="Working status"
              label={chosenWords?.label}
              value={words}
              options={wordOptions}
              onValueChange={value => {
                if (isWorkingWords(value)) setWorkingWords(value);
              }}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsGroup>
    </>
  );
}
