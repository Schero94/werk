import {
  SettingsCard,
  SettingsHeader,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {Switch} from '@/components/ui/switch';
import {FEATURE_FLAGS, useFeatureFlags} from '@/features/feature-flags';

/** Features still being built. Each is off until turned on here. */
export function FeatureFlagsTab({blurb}: {blurb: string}) {
  const flags = useFeatureFlags();

  return (
    <>
      <SettingsHeader title="Feature flags" description={blurb} />
      <SettingsSection
        title="Experimental"
        hint="Each is off until you turn it on here."
      >
        <SettingsCard>
          {FEATURE_FLAGS.length === 0 && (
            <SettingsRow
              title="Nothing behind a flag"
              description="Every feature in this version is on for everyone."
            />
          )}
          {FEATURE_FLAGS.map(f => (
            <SettingsRow key={f.id} title={f.label} description={f.description}>
              <Switch
                checked={flags.enabled(f.id)}
                onCheckedChange={on => flags.set(f.id, on)}
                aria-label={f.label}
              />
            </SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
