import type {UpdateState} from '@n8n-loop/protocol/host-api/ipc';
import {useEffect, useState} from 'react';

import {
  SettingsCard,
  SettingsGroup,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {Button} from '@/components/ui/button';
import {local as localApi} from '@/lib/host';

/** The app's update state, kept current by main's pushes; null where the host can't update (the web client). */
export function useUpdateState(): UpdateState | null {
  const local = localApi();
  const [state, setState] = useState<UpdateState | null>(null);

  useEffect(() => {
    if (!local) return;
    void local.updateState().then(setState);

    return local.onUpdateChanged(setState);
  }, [local]);

  return state;
}

function describe(s: UpdateState): string {
  switch (s.status) {
    case 'disabled':
      return 'The dev build doesn’t update itself.';
    case 'checking':
      return 'Checking for updates…';
    case 'latest':
      return 'You’re on the latest version.';
    case 'downloading':
      return `Downloading ${s.next ?? 'update'}… ${s.percent ?? 0}%`;
    case 'ready':
      return `Version ${s.next} is ready. It installs when you restart.`;
    case 'installing':
      return `Installing ${s.next ?? 'the update'}… the app will reopen.`;
    case 'error':
      return `Couldn’t check for updates: ${s.error ?? 'unknown error'}`;
    default:
      return 'Updates download automatically and install when you restart.';
  }
}

export function UpdatesTab({blurb}: {blurb: string}) {
  const local = localApi();
  const state = useUpdateState();

  return (
    <>
      <SettingsHeader title="Updates" description={blurb} />
      <SettingsGroup>
        <SettingsCard>
          <SettingsRow
            title={state ? `Version ${state.version}` : 'Updates'}
            description={
              state ? describe(state) : 'Only the desktop app updates itself.'
            }
          >
            {state?.status === 'ready' ? (
              <Button onClick={() => void local?.updateInstall()}>
                Restart to update
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={
                  !state ||
                  [
                    'disabled',
                    'checking',
                    'downloading',
                    'installing',
                  ].includes(state.status)
                }
                onClick={() => void local?.updateCheck()}
              >
                Check for updates
              </Button>
            )}
          </SettingsRow>
        </SettingsCard>
      </SettingsGroup>
    </>
  );
}
