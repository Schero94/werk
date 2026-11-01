import {
  type ApprovalPolicy,
  NETWORK_ACCESS,
  NetworkAccess,
} from '@rokura/protocol';
import type {SettingsUpdate} from '@shared/inputs';
import type {AppSettings} from '@shared/types';

import {ChipSelect} from '@/components/chip-select';
import {ShieldIcon} from '@/components/icons';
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

import {POLICIES} from './policies';

export type Save = (update: SettingsUpdate) => Promise<void>;

export function AgentTab({
  settings,
  onSave,
}: {
  settings: AppSettings;
  onSave: Save;
}) {
  const current = POLICIES.find(p => p.value === settings.policy);

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>Permissions</SettingsGroupTitle>
        <InfoHint>
          Applies to every project and takes effect immediately.
        </InfoHint>
      </SettingsGroupHead>
      <SettingsCard>
        <ItemRow>
          <ItemMain>
            <ItemIcon>
              <ShieldIcon size={16} />
            </ItemIcon>
            <ItemText>
              <ItemName>Approval policy</ItemName>
              <ItemDetail title={current?.detail}>
                {current?.detail ??
                  'Decide how much Roku can do without asking.'}
              </ItemDetail>
            </ItemText>
            <ChipSelect
              small
              title="Approval policy"
              label={current?.label ?? settings.policy}
              value={settings.policy}
              aria-label="Approval policy"
              onValueChange={value =>
                void onSave({policy: value as ApprovalPolicy})
              }
              options={POLICIES.map(p => ({value: p.value, label: p.label}))}
            />
          </ItemMain>
        </ItemRow>
        <ItemRow>
          <ItemMain>
            <ItemIcon>
              <ShieldIcon size={16} />
            </ItemIcon>
            <ItemText>
              <ItemName>Network for commands</ItemName>
              <ItemDetail title={NETWORK_ACCESS[settings.network].detail}>
                {NETWORK_ACCESS[settings.network].detail}
              </ItemDetail>
            </ItemText>
            <ChipSelect
              small
              title="Network for commands"
              label={NETWORK_ACCESS[settings.network].label}
              value={settings.network}
              aria-label="Network for commands"
              onValueChange={value =>
                void onSave({network: value as NetworkAccess})
              }
              options={NetworkAccess.options.map(value => ({
                value,
                label: NETWORK_ACCESS[value].label,
              }))}
            />
          </ItemMain>
        </ItemRow>
      </SettingsCard>
    </SettingsGroup>
  );
}
