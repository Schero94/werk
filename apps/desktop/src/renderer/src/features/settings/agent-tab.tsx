import {
  type ApprovalPolicy,
  describeRule,
  NETWORK_ACCESS,
  NetworkAccess,
  type PermissionRule,
} from '@rokura/protocol';
import type {SettingsUpdate} from '@shared/inputs';
import type {AppSettings} from '@shared/types';

import {ChipSelect} from '@/components/chip-select';
import {ShieldIcon, XIcon} from '@/components/icons';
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
import {Button} from '@/components/ui/button';

import {POLICIES} from './policies';

const removeRule = (rule: PermissionRule) =>
  window.rokura.settings({type: 'settings.removeRule', rule});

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
              options={POLICIES.map(p => ({
                value: p.value,
                label: p.label,
              }))}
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
        <ItemRow>
          <ItemMain>
            <ItemIcon>
              <ShieldIcon size={16} />
            </ItemIcon>
            <ItemText>
              <ItemName>Push thread snapshots</ItemName>
              <ItemDetail>
                After each turn, worktree threads save their files to
                refs/rokura/… in the repository. When on, those refs are also
                pushed to origin.
              </ItemDetail>
            </ItemText>
            <ChipSelect
              small
              title="Push thread snapshots"
              label={settings.pushSnapshots ? 'On' : 'Off'}
              value={settings.pushSnapshots ? 'on' : 'off'}
              aria-label="Push thread snapshots"
              onValueChange={value =>
                void onSave({pushSnapshots: value === 'on'})
              }
              options={[
                {value: 'off', label: 'Off'},
                {value: 'on', label: 'On'},
              ]}
            />
          </ItemMain>
        </ItemRow>
      </SettingsCard>
      <SettingsGroupHead>
        <SettingsGroupTitle>Saved answers</SettingsGroupTitle>
        <InfoHint>
          Actions you chose "Don't ask again" for. Deny wins over allow, and
          allow never lifts the read-only policy.
        </InfoHint>
      </SettingsGroupHead>
      <SettingsCard>
        {settings.rules.length === 0 ? (
          <ItemRow>
            <ItemDetail>
              None yet. Tick "Don't ask again" on an approval to add one.
            </ItemDetail>
          </ItemRow>
        ) : (
          settings.rules.map(rule => (
            <ItemRow key={JSON.stringify(rule)}>
              <ItemMain>
                <ItemText>
                  <ItemName>{describeRule(rule)}</ItemName>
                  <ItemDetail>
                    {rule.decision === 'allow'
                      ? 'Always allowed'
                      : 'Always denied'}
                  </ItemDetail>
                </ItemText>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Remove rule"
                  onClick={() => void removeRule(rule)}
                >
                  <XIcon size={12} />
                </Button>
              </ItemMain>
            </ItemRow>
          ))
        )}
      </SettingsCard>
    </SettingsGroup>
  );
}
