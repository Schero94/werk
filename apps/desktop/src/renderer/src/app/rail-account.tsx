import {
  CheckIcon,
  CloudIcon,
  LogOutIcon,
  RefreshCwIcon,
  SmartphoneIcon,
  UserIcon,
} from 'lucide-react';
import {useState} from 'react';

import {GoogleMark} from '@/components/google-mark';
import {Button} from '@/components/ui/button';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {useFeatureFlag} from '@/features/feature-flags';
import {
  accountInitial,
  setAccountStatus,
  useAccountStatus,
} from '@/lib/account';
import {local} from '@/lib/host';
import {cn} from '@/lib/utils';

/**
 * Quiet account button at the foot of the rail, below Settings: hidden when the `account` flag is off and the user is
 * signed out, or on web. Opens a popover with Google sign-in (signed out) or account summary + sign-out (signed in).
 */
export function RailAccountButton({
  onOpenAccountSettings,
}: {
  onOpenAccountSettings: () => void;
}) {
  const accountFlag = useFeatureFlag('account');
  const status = useAccountStatus();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!local() || !status) return null;
  if (!accountFlag && !status.signedIn) return null;

  const signedIn = status.signedIn;
  const working = busy || Boolean(status.busy);
  const shownError = error || status.error;
  const displayName =
    status.account?.name || status.account?.email || 'Account';

  const initial = accountInitial(status.account);

  let signInLabel = 'Continue with Google';
  if (status.busy === 'signing-in') signInLabel = 'Finish in browser…';
  else if (status.busy === 'uploading') signInLabel = 'Uploading…';

  const signIn = async () => {
    const api = local();
    if (!api) return;
    setBusy(true);
    setError(null);

    try {
      const next = await api.accountSignIn();
      setAccountStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={signedIn ? displayName : 'Sign in'}
                  className={cn(
                    'relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[9px] text-muted-ink outline-none transition-[background-color,color,box-shadow] duration-(--duration-fast) ease-(--ease-out) hover:bg-[color-mix(in_oklab,var(--color-floor-hover),var(--color-ink)_7%)] hover:text-ink focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-solid',
                    open &&
                      'bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_9%)] text-ink shadow-(--shadow-card-edge)',
                  )}
                />
              }
            >
              {signedIn ? (
                <span className="flex size-6 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">
                  {initial}
                </span>
              ) : (
                <UserIcon size={17} />
              )}
            </PopoverTrigger>
          }
        />
        <TooltipContent side="right" sideOffset={8}>
          {signedIn ? displayName : 'Sign in'}
        </TooltipContent>
      </Tooltip>

      <PopoverContent
        side="right"
        align="end"
        sideOffset={12}
        className="w-[300px] p-4"
      >
        {signedIn ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[12px] font-semibold text-primary">
                {initial}
              </span>
              <div className="min-w-0">
                <div className="type-small truncate font-medium text-ink">
                  {displayName}
                </div>
                {status.account?.email &&
                  status.account.email !== displayName && (
                    <div className="type-caption truncate text-muted-ink">
                      {status.account.email}
                    </div>
                  )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 rounded-(--radius-sm) bg-floor-hover px-2.5 py-1.5 type-caption text-ink">
              <CheckIcon size={13} className="shrink-0 text-primary" />
              Cloud sandboxes &amp; sync active
            </div>
            {status.syncProgress && (
              <div className="space-y-1">
                <div className="truncate type-caption text-muted-ink">
                  {status.syncProgress.label}
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-floor-hover">
                  <div
                    className="h-full rounded-full bg-cta transition-[width] duration-200"
                    style={{
                      width: `${
                        status.syncProgress.total > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (status.syncProgress.done /
                                  status.syncProgress.total) *
                                  100,
                              ),
                            )
                          : 15
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}
            {shownError && (
              <div className="type-caption text-error-ink">{shownError}</div>
            )}
            <div className="flex flex-col gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={working}
                onClick={() => {
                  setOpen(false);
                  onOpenAccountSettings();
                }}
              >
                Account &amp; Cloud settings
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={working}
                onClick={() => void signOut()}
              >
                <LogOutIcon size={13} />
                {status.busy === 'signing-out'
                  ? 'Signing out…'
                  : 'Sign out (return to local)'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="space-y-1">
              <div className="type-small font-medium text-ink">
                Use n8n Loop in the cloud
              </div>
              <p className="type-caption leading-relaxed text-muted-ink">
                Optional. Keep working locally as long as you want, or sign in
                to unlock:
              </p>
            </div>
            <ul className="space-y-1.5 type-caption text-ink">
              <li className="flex items-center gap-2">
                <CloudIcon size={13} className="shrink-0 text-muted-ink" />
                Run threads in cloud sandboxes
              </li>
              <li className="flex items-center gap-2">
                <SmartphoneIcon size={13} className="shrink-0 text-muted-ink" />
                Continue threads from your phone or browser
              </li>
              <li className="flex items-center gap-2">
                <RefreshCwIcon size={13} className="shrink-0 text-muted-ink" />
                Sync threads, bots &amp; keys across devices
              </li>
            </ul>
            {status.syncProgress && (
              <div className="space-y-1">
                <div className="truncate type-caption text-muted-ink">
                  {status.syncProgress.label}
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-floor-hover">
                  <div
                    className="h-full rounded-full bg-cta transition-[width] duration-200"
                    style={{
                      width: `${
                        status.syncProgress.total > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (status.syncProgress.done /
                                  status.syncProgress.total) *
                                  100,
                              ),
                            )
                          : 15
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}
            {shownError && (
              <div className="type-caption text-error-ink">{shownError}</div>
            )}
            <Button
              size="sm"
              className="w-full justify-center"
              disabled={working}
              onClick={() => void signIn()}
            >
              <GoogleMark />
              {signInLabel}
            </Button>
            <div className="type-caption text-center text-muted-ink">
              Your local threads &amp; settings carry over.
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
