import type {AppSettings} from '@shared/types';
import type {ReactNode} from 'react';

import {ChipSelect} from '@/components/chip-select';
import {BrainIcon, SparkIcon} from '@/components/icons';
import {InfoHint} from '@/components/info-hint';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';

import type {Save} from './agent-tab';

/** The ChipSelect value for "pick automatically"; it can't be empty, since that isn't a model id. */
const AUTO = 'auto';

/** Which enabled model the side jobs run on: quick background work, and subagents. */
export function TaskModels({
  settings,
  onSave,
}: {
  settings: AppSettings;
  onSave: Save;
}) {
  if (settings.models.length === 0) return null;

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>Default models</SettingsGroupTitle>
        <InfoHint>
          Pick from your enabled models. Applies to every project from the next
          message.
        </InfoHint>
      </SettingsGroupHead>
      <SettingsCard>
        <TaskModelRow
          icon={<SparkIcon size={16} />}
          name="Small model"
          detail="Quick background jobs, such as naming new threads. Runs with as little reasoning as the model allows."
          autoLabel="Automatic"
          autoDetail="Claude Haiku for Anthropic threads, GPT nano for OpenAI, else the thread's model."
          value={settings.smallModelId}
          settings={settings}
          onChange={id => onSave({smallModelId: id})}
        />
        <TaskModelRow
          icon={<BrainIcon size={16} />}
          name="Subagent model"
          detail="What subagents the agent hands research to run on, at that model's effort."
          autoLabel="Same as thread"
          autoDetail="Subagents run on the model of the thread that started them."
          value={settings.subagentModelId}
          settings={settings}
          onChange={id => onSave({subagentModelId: id})}
        />
        <TaskModelRow
          icon={<SparkIcon size={16} />}
          name="Memory model"
          detail="What condenses long threads into observations in the background. It reads much of the thread at once, so a large context window helps. Runs with as little reasoning as the model allows."
          autoLabel="Same as small model"
          autoDetail="Uses the small model."
          value={settings.observerModelId}
          settings={settings}
          onChange={id => onSave({observerModelId: id})}
        />
      </SettingsCard>
    </SettingsGroup>
  );
}

function TaskModelRow({
  icon,
  name,
  detail,
  autoLabel,
  autoDetail,
  value,
  settings,
  onChange,
}: {
  icon: ReactNode;
  name: string;
  detail: string;
  autoLabel: string;
  autoDetail: string;
  value: string | null;
  settings: AppSettings;
  onChange: (id: string | null) => Promise<void>;
}) {
  const chosen = settings.models.find(m => m.id === value);
  const text = chosen ? detail : `${detail} ${autoDetail}`;

  return (
    <ItemRow>
      <ItemMain>
        <ItemIcon>{icon}</ItemIcon>
        <ItemText>
          <ItemName>{name}</ItemName>
          <ItemDetail title={text}>{text}</ItemDetail>
        </ItemText>
        <ChipSelect
          small
          title={name}
          aria-label={name}
          label={chosen?.name ?? autoLabel}
          value={chosen?.id ?? AUTO}
          onValueChange={next => void onChange(next === AUTO ? null : next)}
          options={[
            {value: AUTO, label: autoLabel},
            ...settings.models.map(m => ({
              value: m.id,
              label: `${m.name} · ${m.providerName}`,
            })),
          ]}
        />
      </ItemMain>
    </ItemRow>
  );
}
