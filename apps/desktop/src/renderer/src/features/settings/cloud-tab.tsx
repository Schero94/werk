import type {
  CloudMachineSize,
  ThreadPlacementDefault,
} from '@n8n-loop/protocol';
import type {AppSettings} from '@n8n-loop/protocol/host-api/types';
import {
  DownloadIcon,
  Loader2Icon,
  LogOutIcon,
  RefreshCwIcon,
  UploadIcon,
} from 'lucide-react';
import {useState} from 'react';

import {
  AccountErrorBanner,
  SyncProgressBar,
} from '@/components/account-sync-status';
import {GoogleMark} from '@/components/google-mark';
import {
  SettingsCard,
  SettingsHeader,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {
  accountInitial,
  formatAccountError,
  setAccountStatus,
  useAccountStatus,
} from '@/lib/account';
import {local} from '@/lib/host';

import type {Save} from './agent-tab';

const PLACEMENT_OPTIONS: {value: ThreadPlacementDefault; label: string}[] = [
  {value: 'cloud', label: 'Cloud sandbox'},
  {value: 'local', label: 'This computer'},
];

const SIZE_OPTIONS: {
  value: CloudMachineSize;
  label: string;
  description: string;
}[] = [
  {
    value: 'small',
    label: 'Small',
    description: '1 vCPU · 1 GB RAM · 3 GB disk',
  },
  {
    value: 'medium',
    label: 'Medium',
    description: '2 vCPU · 4 GB RAM · 8 GB disk',
  },
  {
    value: 'large',
    label: 'Large',
    description: '4 vCPU · 8 GB RAM · 10 GB disk',
  },
];

/**
 * Desktop account + cloud settings: when running on desktop and signed out, shows only the optional Google sign-in
 * card (keeping cloud sandbox controls out of the way until signed in, unless the `cloud` flag is explicitly turned on
 * for local/self-hosted Daytona). Once signed in — or on web — shows account info and cloud sandbox defaults.
 */
export function CloudTab({
  settings,
  blurb,
  onSave,
}: {
  settings: AppSettings;
  blurb: string;
  onSave: Save;
}) {
  const {daytona} = settings;
  const placement = daytona.defaultPlacement ?? 'cloud';
  const size = daytona.machineSize ?? 'medium';
  const isDesktop = Boolean(local());
  const accountStatus = useAccountStatus();
  const signedIn = Boolean(accountStatus?.signedIn);
  const showDesktopAccount =
    isDesktop && (Boolean(settings.featureFlags.account) || signedIn);

  const showCloudControls =
    !isDesktop || signedIn || Boolean(settings.featureFlags.cloud);

  let description = blurb;

  if (showDesktopAccount) {
    description = signedIn
      ? 'Signed in. Your threads sync with your cloud account and can run in cloud sandboxes.'
      : 'Running locally on this computer. Sign in only if you want cloud sandboxes, sync, or phone access.';
  }

  return (
    <>
      <SettingsHeader title="Account & Cloud" description={description} />

      {showDesktopAccount && <DesktopAccountSection />}

      {showCloudControls && (
        <>
          <SettingsSection
            title="Cloud sandboxes"
            hint="Used for new threads and projects unless a project sets its own override."
          >
            <SettingsCard>
              <SettingsRow
                title="New threads run in"
                description="Where new threads start by default. Projects without a git remote always run locally."
              >
                <SettingsSelect
                  aria-label="New threads run in"
                  value={placement}
                  label={
                    PLACEMENT_OPTIONS.find(o => o.value === placement)?.label
                  }
                  options={PLACEMENT_OPTIONS}
                  onValueChange={value => {
                    if (value === 'local' || value === 'cloud') {
                      void onSave({defaultPlacement: value});
                    }
                  }}
                />
              </SettingsRow>
              <SettingsRow
                title="Machine size"
                description={
                  SIZE_OPTIONS.find(o => o.value === size)?.description ??
                  'Resources for new cloud sandboxes.'
                }
              >
                <SettingsSelect
                  aria-label="Machine size"
                  value={size}
                  label={SIZE_OPTIONS.find(o => o.value === size)?.label}
                  options={SIZE_OPTIONS}
                  onValueChange={value => {
                    if (
                      value === 'small' ||
                      value === 'medium' ||
                      value === 'large'
                    ) {
                      void onSave({machineSize: value});
                    }
                  }}
                />
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection
            title="Daytona"
            hint="Each cloud thread gets its own Daytona sandbox. Keys are stored encrypted on the host and never shown again."
          >
            <SettingsCard>
              <SecretRow
                title="API key"
                description="From the Daytona dashboard, under API Keys."
                isSet={daytona.hasApiKey}
                onSave={value => onSave({daytonaApiKey: value})}
              />
              <TextRow
                title="API URL"
                description="Leave empty for Daytona's own cloud."
                value={daytona.apiUrl ?? ''}
                placeholder="https://app.daytona.io/api"
                onSave={value => onSave({daytonaApiUrl: value || null})}
              />
            </SettingsCard>
          </SettingsSection>

          <SettingsSection
            title="Git"
            hint="Sandboxes clone and push over HTTPS with this token. Cloud threads don't start until both it and the Daytona key are set."
          >
            <SettingsCard>
              <SecretRow
                title="GitHub token"
                description="Required. Paste what gh auth token prints, or make one with access to your repositories."
                isSet={daytona.hasGitToken}
                onSave={value => onSave({gitToken: value})}
              />
            </SettingsCard>
          </SettingsSection>
        </>
      )}
    </>
  );
}

/**
 * Desktop account card: when signed out, a single Google sign-in row; when signed in, account details, sign-out,
 * and `gh` CLI token sync.
 */
function DesktopAccountSection() {
  const status = useAccountStatus();
  const [busy, setBusy] = useState(false);
  const [ghMsg, setGhMsg] = useState<string | null>(null);
  const [localError, setLocalError] = useState<{
    signedIn: boolean;
    message: string;
  } | null>(null);

  if (!status) return null;

  const signedIn = status.signedIn;
  const working = busy || Boolean(status.busy);
  const shownError =
    (localError?.signedIn === signedIn ? localError.message : null) ||
    status.error;

  const setError = (message: string | null) =>
    setLocalError(message ? {signedIn, message} : null);

  const signIn = async () => {
    const api = local();
    if (!api) return;
    setBusy(true);
    setError(null);

    try {
      const next = await api.accountSignIn();
      setAccountStatus(next);
    } catch (err) {
      setError(formatAccountError(err));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    const api = local();
    if (!api) return;
    setBusy(true);
    setError(null);

    try {
      const next = await api.accountSignOut();
      setAccountStatus(next);
    } catch (err) {
      setError(formatAccountError(err));
    } finally {
      setBusy(false);
    }
  };

  const syncGh = async () => {
    const api = local();
    if (!api) return;
    setGhMsg(null);
    setError(null);

    try {
      const res = await api.syncGhToken();

      if (res.status === 'synced') setGhMsg('GitHub token synced from gh CLI.');
      else if (res.status === 'unchanged')
        setGhMsg('GitHub token is already up to date.');
      else
        setGhMsg(
          'No GitHub CLI login found. Run `gh auth login` in your terminal.',
        );
    } catch (err) {
      setError(formatAccountError(err));
    }
  };

  const toggleAutoSync = async (enabled: boolean) => {
    const api = local();
    if (!api) return;
    setError(null);

    try {
      const next = await api.accountSetAutoSync(enabled);
      setAccountStatus(next);
    } catch (err) {
      setError(formatAccountError(err));
    }
  };

  const syncUpload = async () => {
    const api = local();
    if (!api) return;
    setError(null);

    try {
      const next = await api.accountSyncUpload();
      setAccountStatus(next);
    } catch (err) {
      setError(formatAccountError(err));
    }
  };

  const syncDownload = async () => {
    const api = local();
    if (!api) return;
    setError(null);

    try {
      const next = await api.accountSyncDownload();
      setAccountStatus(next);
    } catch (err) {
      setError(formatAccountError(err));
    }
  };

  const cancelSync = async () => {
    const api = local();
    if (!api) return;
    setError(null);

    try {
      const next = await api.accountCancelSync();
      setAccountStatus(next);
    } catch (err) {
      setError(formatAccountError(err));
    }
  };

  if (signedIn) {
    const signingOut = status.busy === 'signing-out';
    const backgroundSyncing = !signingOut && Boolean(status.syncProgress);
    const displayName =
      status.account?.name || status.account?.email || 'Signed in';

    let subline = 'Signed in to n8n Loop Cloud';

    if (signingOut) {
      subline = status.syncProgress
        ? 'Copying your threads, bots, and settings back to this computer…'
        : 'Disconnecting your cloud account…';
    } else if (status.account?.email && status.account.email !== displayName) {
      subline = status.account.email;
    }

    return (
      <SettingsSection
        title="Account"
        hint="Manage your cloud account and optional background sync with this computer."
      >
        <SettingsCard>
          <SettingsRow
            icon={
              <span className="flex size-8 items-center justify-center rounded-full border border-hairline bg-floor-hover type-small font-medium text-ink">
                {accountInitial(status.account)}
              </span>
            }
            title={signingOut ? 'Signing out' : displayName}
            description={subline}
          >
            {signingOut ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 type-caption text-muted-soft">
                  <Loader2Icon size={13} className="animate-spin" />
                  Signing out…
                </span>
                {status.syncProgress && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 px-3"
                    onClick={() => void cancelSync()}
                  >
                    Skip sync
                  </Button>
                )}
              </div>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-8 px-3"
                disabled={working}
                onClick={() => void signOut()}
              >
                <LogOutIcon size={13} />
                Sign out
              </Button>
            )}
          </SettingsRow>
          {signingOut && status.syncProgress && (
            <div className="border-t border-hairline-soft py-3.5">
              <SyncProgressBar progress={status.syncProgress} />
            </div>
          )}
          {!signingOut && (
            <>
              <SettingsRow
                title="Sync data"
                description="Copy threads, bots, and settings between this computer and the cloud in the background."
              >
                {backgroundSyncing ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 px-3"
                    onClick={() => void cancelSync()}
                  >
                    Cancel
                  </Button>
                ) : (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 px-3"
                      disabled={working}
                      onClick={() => void syncUpload()}
                    >
                      <UploadIcon size={13} />
                      Upload
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 px-3"
                      disabled={working}
                      onClick={() => void syncDownload()}
                    >
                      <DownloadIcon size={13} />
                      Download
                    </Button>
                  </div>
                )}
              </SettingsRow>
              {backgroundSyncing && status.syncProgress && (
                <div className="border-t border-hairline-soft py-3.5">
                  <SyncProgressBar progress={status.syncProgress} />
                </div>
              )}
              <SettingsRow
                title="Sync on sign-in and sign-out"
                description="Automatically copy threads and settings when signing in or out. Leave off to sync only when you trigger it."
              >
                <Switch
                  checked={Boolean(status.autoSync)}
                  onCheckedChange={on => void toggleAutoSync(on)}
                  aria-label="Sync on sign-in and sign-out"
                />
              </SettingsRow>
              <SettingsRow
                title="GitHub CLI token"
                description={
                  ghMsg ??
                  'Keeps cloud sandboxes signed in to GitHub using your local gh auth token.'
                }
              >
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-3"
                  disabled={working}
                  onClick={() => void syncGh()}
                >
                  <RefreshCwIcon size={13} />
                  Sync now
                </Button>
              </SettingsRow>
            </>
          )}
          {shownError && (
            <div className="border-t border-hairline-soft py-3.5">
              <AccountErrorBanner error={shownError} />
            </div>
          )}
        </SettingsCard>
      </SettingsSection>
    );
  }

  let rowTitle = 'Sign in with Google';
  let rowDescription =
    'Connect your cloud account for cloud sandboxes and phone access. Local data sync is optional and runs in the background when triggered.';

  if (status.busy === 'signing-in') {
    rowTitle = 'Waiting for sign-in';
    rowDescription =
      'Finish signing in in your browser to connect your account.';
  } else if (status.busy === 'uploading') {
    rowTitle = 'Syncing to cloud';
    rowDescription = 'Uploading your local threads and settings.';
  }

  return (
    <SettingsSection
      title="Cloud account"
      hint="Optional. Everything works locally without an account."
    >
      <SettingsCard>
        <SettingsRow title={rowTitle} description={rowDescription}>
          {working ? (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 type-caption text-muted-soft">
                <Loader2Icon size={13} className="animate-spin" />
                {status.busy === 'signing-in' ? 'Waiting…' : 'Syncing…'}
              </span>
              {status.busy === 'uploading' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-3"
                  onClick={() => void cancelSync()}
                >
                  Skip sync
                </Button>
              )}
            </div>
          ) : (
            <Button className="h-8 gap-2 px-3" onClick={() => void signIn()}>
              <GoogleMark size={14} />
              Continue with Google
            </Button>
          )}
        </SettingsRow>
        {status.syncProgress && (
          <div className="border-t border-hairline-soft py-3.5">
            <SyncProgressBar progress={status.syncProgress} />
          </div>
        )}
        {!working && (
          <SettingsRow
            title="Sync on sign-in and sign-out"
            description="Automatically copy threads and settings when signing in or out. Leave off to sync only when you trigger it."
          >
            <Switch
              checked={Boolean(status.autoSync)}
              onCheckedChange={on => void toggleAutoSync(on)}
              aria-label="Sync on sign-in and sign-out"
            />
          </SettingsRow>
        )}
        {shownError && (
          <div className="border-t border-hairline-soft py-3.5">
            <AccountErrorBanner error={shownError} />
          </div>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

/** A write-only secret: shows whether one is saved, takes a new one, and can clear it. */
function SecretRow({
  title,
  description,
  isSet,
  onSave,
}: {
  title: string;
  description: string;
  isSet: boolean;
  onSave: (value: string | null) => Promise<void>;
}) {
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);

  const save = async () => {
    if (!value.trim()) return;
    await onSave(value.trim());
    setValue('');
    setEditing(false);
  };

  return (
    <SettingsRow title={title} description={description}>
      {isSet && !editing ? (
        <>
          <span className="type-small text-muted-ink">Saved</span>
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-3"
            onClick={() => setEditing(true)}
          >
            Replace
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-3"
            onClick={() => void onSave(null)}
          >
            Remove
          </Button>
        </>
      ) : (
        <div className="flex w-80 items-center gap-2">
          <Input
            type="password"
            autoComplete="off"
            aria-label={title}
            className="h-8 flex-1"
            value={value}
            onChange={e => setValue(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') void save();

              if (e.key === 'Escape' && isSet) {
                e.stopPropagation();
                setEditing(false);
              }
            }}
          />
          <Button
            size="sm"
            className="h-8 px-3"
            disabled={!value.trim()}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      )}
    </SettingsRow>
  );
}

/** A plain text setting, saved when it loses focus or on Enter. */
function TextRow({
  title,
  description,
  value,
  placeholder,
  onSave,
}: {
  title: string;
  description: string;
  value: string;
  placeholder: string;
  onSave: (value: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);

  const commit = () => {
    if (draft.trim() !== value) void onSave(draft.trim());
  };

  return (
    <SettingsRow title={title} description={description}>
      <Input
        aria-label={title}
        className="h-8 w-80"
        value={draft}
        placeholder={placeholder}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => e.key === 'Enter' && commit()}
      />
    </SettingsRow>
  );
}
