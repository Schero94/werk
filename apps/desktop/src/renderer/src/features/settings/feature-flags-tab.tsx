import {useState} from 'react';

import {
  AccountErrorBanner,
  SyncProgressBar,
} from '@/components/account-sync-status';
import {
  SettingsCard,
  SettingsHeader,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {Switch} from '@/components/ui/switch';
import {
  FEATURE_FLAGS,
  type FeatureFlagId,
  useFeatureFlags,
} from '@/features/feature-flags';
import {
  formatAccountError,
  isCloudActive,
  setAccountStatus,
  useAccountStatus,
} from '@/lib/account';
import {host, local} from '@/lib/host';

const IDS = Object.keys(FEATURE_FLAGS) as FeatureFlagId[];

/** Features still being built. Each is off until turned on here (the dev build starts with them on). */
export function FeatureFlagsTab({blurb}: {blurb: string}) {
  const flags = useFeatureFlags();
  const account = useAccountStatus();
  const [switchingToLocal, setSwitchingToLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleToggle = async (id: FeatureFlagId, on: boolean) => {
    setError(null);

    if (id === 'cloud' && !on && local() && account?.signedIn) {
      const api = local()!;
      setSwitchingToLocal(true);

      try {
        // Persist cloud: false before sign-out copies the account snapshot down to local storage.
        await host.updateSettings({featureFlags: {cloud: false}});
        const next = await api.accountSignOut();
        setAccountStatus(next);
      } catch (err) {
        await host
          .updateSettings({featureFlags: {cloud: true}})
          .catch(() => {});

        setError(formatAccountError(err));
      } finally {
        setSwitchingToLocal(false);
      }

      return;
    }

    flags.set(id, on);
  };

  return (
    <>
      <SettingsHeader title="Feature flags" description={blurb} />
      <SettingsSection
        title="Experimental"
        hint="Each is off until you turn it on here."
      >
        <SettingsCard>
          {IDS.length === 0 && (
            <SettingsRow
              title="Nothing behind a flag"
              description="Every feature in this version is on for everyone."
            />
          )}
          {IDS.map(id => {
            const isCloud = id === 'cloud';
            const checked =
              flags.enabled(id) || (isCloud && Boolean(account?.signedIn));

            const disabled =
              isCloud && (switchingToLocal || Boolean(account?.busy));

            return (
              <SettingsRow
                key={id}
                title={FEATURE_FLAGS[id].label}
                description={
                  isCloud && switchingToLocal
                    ? isCloudActive(account)
                      ? 'Copying your latest threads to this computer and returning to local mode…'
                      : 'Disconnecting your cloud account…'
                    : FEATURE_FLAGS[id].description
                }
              >
                <Switch
                  checked={checked}
                  disabled={disabled}
                  onCheckedChange={on => void handleToggle(id, on)}
                  aria-label={FEATURE_FLAGS[id].label}
                />
              </SettingsRow>
            );
          })}
        </SettingsCard>
        {account?.syncProgress && switchingToLocal && (
          <SyncProgressBar progress={account.syncProgress} />
        )}
        {error && <AccountErrorBanner error={error} />}
      </SettingsSection>
    </>
  );
}
