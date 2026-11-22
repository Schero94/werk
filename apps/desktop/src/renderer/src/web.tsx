import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';

import {PairPage} from '@/app/pair-page';
import {installHost} from '@/lib/host';
import {remoteHost} from '@/lib/remote-host';
import {applyTheme} from '@/lib/theme';

import './styles/index.css';

/** The web client's entry: the desktop renderer, talking to the cloud host that serves this page. */

const TOKEN_KEY = 'rokura.deviceToken';
const RELOADED_KEY = 'n8n-loop.reloadedForHost';
// The cloud host serves this page, so its API is on the same origin.
const BASE = '';

applyTheme();
const token = localStorage.getItem(TOKEN_KEY);

if (token) {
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
    }),
  );

  // The app reads the host as its modules load, so it's imported only once the host is in place.
  void import('./main');
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PairPage
        base={BASE}
        onPaired={paired => {
          localStorage.setItem(TOKEN_KEY, paired);
          location.reload();
        }}
      />
    </StrictMode>,
  );
}
