import {
  CheckIcon,
  EyeOffIcon,
  ListIcon,
  MonitorIcon,
  RepeatIcon,
  TypeIcon,
} from 'lucide-react';
import {type ReactElement, useId, useState} from 'react';

import {
  SettingsCard,
  SettingsHeader,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {Button} from '@/components/ui/button';
import {Switch} from '@/components/ui/switch';
import {Textarea} from '@/components/ui/textarea';
import {
  setAccessibility,
  useAccessibility,
  useIncreasedContrast,
  useReducedMotion,
} from '@/lib/accessibility';
import {
  DEFAULT_PHRASES,
  isWorkingWords,
  resetPhrases,
  setPhrases,
  setWorkingWords,
  useWorkingPhrases,
  useWorkingWords,
} from '@/lib/working-words';

const wordOptions = {
  off: {
    value: 'off',
    label: 'Off',
    description: 'Show only a still icon.',
    icon: <EyeOffIcon size={12} />,
  },
  plain: {
    value: 'plain',
    label: 'Plain',
    description: 'Show “Thinking…” without animation.',
    icon: <TypeIcon size={12} />,
  },
  playful: {
    value: 'playful',
    label: 'Rotating',
    description: 'Change the phrase every four seconds.',
    icon: <RepeatIcon size={12} />,
  },
  custom: {
    value: 'custom',
    label: 'Custom',
    description: 'Rotate through your own phrases every four seconds.',
    icon: <ListIcon size={12} />,
  },
};

function PhraseList(): ReactElement {
  const saved = useWorkingPhrases();
  // Keep the raw text so blank lines and a trailing newline survive while typing.
  const [text, setText] = useState(() => saved.join('\n'));
  const id = useId();

  return (
    <SettingsRow
      title="Your phrases"
      description="One phrase per line. Blank lines are ignored."
      descriptionId={id}
    >
      <div className="flex w-72 flex-col items-start gap-1.5">
        <Textarea
          aria-label="Your phrases"
          aria-describedby={id}
          rows={5}
          spellCheck={false}
          value={text}
          onChange={e => {
            setText(e.target.value);
            setPhrases(e.target.value.split('\n'));
          }}
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            resetPhrases();
            setText(DEFAULT_PHRASES.join('\n'));
          }}
        >
          Reset to defaults
        </Button>
      </div>
    </SettingsRow>
  );
}

function DeviceSetting({
  title,
  description,
  always,
  active,
  onChange,
}: {
  title: string;
  description: string;
  always: boolean;
  active: boolean;
  onChange: (enabled: boolean) => void;
}): ReactElement {
  const id = useId();
  const device = active ? 'System (on)' : 'System (off)';

  return (
    <SettingsRow title={title} description={description} descriptionId={id}>
      <SettingsSelect
        aria-label={title}
        aria-describedby={id}
        label={always ? 'Always' : device}
        value={always ? 'always' : 'system'}
        options={[
          {
            value: 'system',
            label: 'System',
            description: 'Follow your device setting.',
            icon: <MonitorIcon size={12} />,
          },
          {
            value: 'always',
            label: 'Always',
            description: 'Keep this on in n8n Werk.',
            icon: <CheckIcon size={12} />,
          },
        ]}
        onValueChange={value => onChange(value === 'always')}
      />
    </SettingsRow>
  );
}

export function AccessibilityTab({blurb}: {blurb: string}): ReactElement {
  const prefs = useAccessibility();
  const reduced = useReducedMotion();
  const contrast = useIncreasedContrast();
  const words = useWorkingWords();
  const selected = wordOptions[words];
  const wordsId = useId();
  const progressId = useId();
  const readerId = useId();

  return (
    <>
      <SettingsHeader title="Accessibility" description={blurb} />
      <SettingsSection
        title="Motion and activity"
        hint="What you see while the agent works."
      >
        <SettingsCard>
          <DeviceSetting
            title="Reduce motion"
            description="Stop animations, smooth scrolling and rotating phrases."
            always={prefs.reduceMotion}
            active={reduced}
            onChange={reduceMotion => setAccessibility({reduceMotion})}
          />
          <SettingsRow
            title="Spinner words"
            descriptionId={wordsId}
            description={
              reduced && (words === 'playful' || words === 'custom')
                ? 'n8n Werk shows “Thinking…” while reduced motion is on.'
                : selected.description
            }
          >
            <SettingsSelect
              aria-label="Spinner words"
              aria-describedby={wordsId}
              label={selected.label}
              value={words}
              options={Object.values(wordOptions)}
              onValueChange={value => {
                if (isWorkingWords(value)) setWorkingWords(value);
              }}
            />
          </SettingsRow>
          {words === 'custom' && <PhraseList />}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Display"
        hint="Make controls and text easier to see."
      >
        <SettingsCard>
          <DeviceSetting
            title="Increase contrast"
            description="Make text, borders and keyboard focus more distinct."
            always={prefs.increaseContrast}
            active={contrast}
            onChange={increaseContrast => setAccessibility({increaseContrast})}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Screen readers"
        hint="Choose what your screen reader can read."
      >
        <SettingsCard>
          <SettingsRow
            title="Announce progress"
            descriptionId={progressId}
            description="Announce when the agent starts, needs your input or finishes."
          >
            <Switch
              aria-label="Announce progress"
              aria-describedby={progressId}
              checked={prefs.announceProgress}
              onCheckedChange={announceProgress =>
                setAccessibility({announceProgress})
              }
            />
          </SettingsRow>
          <SettingsRow
            title="Terminal and code editor support"
            descriptionId={readerId}
            description="Make terminal output available to screen readers and turn on screen reader mode in code editors."
          >
            <Switch
              aria-label="Terminal and code editor support"
              aria-describedby={readerId}
              checked={prefs.screenReader}
              onCheckedChange={screenReader => setAccessibility({screenReader})}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
