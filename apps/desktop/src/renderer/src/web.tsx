import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';

import {PairPage} from '@/app/pair-page';
import {finishSignIn} from '@/app/sign-in';
import {SignInPage} from '@/app/sign-in-page';
import {HOST_RECONNECTED_EVENT, installHost} from '@/lib/host';
import {remoteHost} from '@/lib/remote-host';
import {applyTheme} from '@/lib/theme';

import './styles/index.css';

/** The web client's entry: the desktop renderer, talking to the cloud host that serves this page. */

const TOKEN_KEY = 'rokura.deviceToken';
const RELOADED_KEY = 'n8n-loop.reloadedForHost';
const PRELOAD_RELOAD_KEY = 'n8n-loop.reloadedForAssets';
// The cloud host serves this page, so its API is on the same origin.
const BASE = '';

// After a server rebuild, an already-open tab can request a retired hashed chunk (e.g. Monaco or xterm loaded via
// React.lazy). Reload once so the browser fetches the new HTML and chunk manifest instead of crashing into a blank screen.
const reloadKey = `${PRELOAD_RELOAD_KEY}:${location.pathname}`;
window.addEventListener('vite:preloadError', event => {
  if (sessionStorage.getItem(reloadKey)) return;
  event.preventDefault();
  sessionStorage.setItem(reloadKey, '1');
  location.reload();
});

// Clear the guard only after the page has settled so a persistent broken chunk cannot cause a reload loop.
window.setTimeout(() => sessionStorage.removeItem(reloadKey), 10_000);

function start(token: string): void {
  installHost(
    remoteHost({
      base: BASE,
      token,
      onUnauthorized: () => {
        localStorage.removeItem(TOKEN_KEY);
        location.reload();
      },
      // The host serves this page, so a newer host means a newer page: load it once, and don't loop if it's still old.
      onOutdated: message => {
        if (sessionStorage.getItem(RELOADED_KEY)) return console.error(message);
        sessionStorage.setItem(RELOADED_KEY, '1');
        location.reload();
      },
      onReconnect: () => {
        window.dispatchEvent(new Event(HOST_RECONNECTED_EVENT));
      },
    }),
  );

  // The app reads the host as its modules load, so it's imported only once the host is in place.
  void import('./main');
}

/** No token yet: pair with a code (one person's server) or sign in (an accounts' server). */
async function frontDoor(): Promise<void> {
  const root = createRoot(document.getElementById('root')!);
  let error: string | undefined;

  try {
    const signedIn = await finishSignIn(BASE);

    if (signedIn) {
      localStorage.setItem(TOKEN_KEY, signedIn);
      root.unmount();

      return start(signedIn);
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  const caps = (await fetch(`${BASE}/api/capabilities`)
    .then(r => r.json())
    .catch(() => ({}))) as {signIn?: 'pairing' | 'google' | 'local'};

  root.render(
    <StrictMode>
      {caps.signIn === 'google' || caps.signIn === 'local' ? (
        <SignInPage base={BASE} provider={caps.signIn} error={error} />
      ) : (
        <PairPage
          base={BASE}
          onPaired={paired => {
            localStorage.setItem(TOKEN_KEY, paired);
            location.reload();
          }}
        />
      )}
    </StrictMode>,
  );
}

applyTheme();
const token = localStorage.getItem(TOKEN_KEY);

if (token) start(token);
else void frontDoor();
