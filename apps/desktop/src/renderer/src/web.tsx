import {type FormEvent, StrictMode, useState} from 'react';
import {createRoot} from 'react-dom/client';

import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {installHost} from '@/lib/host';
import {remoteHost} from '@/lib/remote-host';
import {applyTheme} from '@/lib/theme';

import './styles/index.css';

/** The web client's entry: the desktop renderer, talking to the cloud host that serves this page. */

const TOKEN_KEY = 'rokura.deviceToken';
// The cloud host serves this page, so its API is on the same origin.
const BASE = '';

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : 'Linux';

  return `Browser on ${os}`;
}

function Pair() {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const res = await fetch(`${BASE}/api/pair`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({code, name: deviceName()}),
      });

      const body = (await res.json()) as {token?: string; error?: string};
      if (!res.ok || !body.token)
        throw new Error(body.error ?? 'Pairing failed.');
      localStorage.setItem(TOKEN_KEY, body.token);
      location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <main className="flex h-full items-center justify-center p-6">
      <form
        onSubmit={e => void submit(e)}
        className="flex w-full max-w-sm flex-col gap-3"
      >
        <h1 className="type-title text-ink">Pair this device</h1>
        <p className="type-small text-muted-ink">
          Enter the six-digit code from the cloud host&apos;s log. Each device
          gets its own access, which you can revoke later.
        </p>
        <Input
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          value={code}
          onChange={e => setCode(e.target.value)}
        />
        {error && <p className="type-small text-error-ink">{error}</p>}
        <Button type="submit" disabled={busy || code.trim().length < 6}>
          Pair
        </Button>
      </form>
    </main>
  );
}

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
    }),
  );

  // The app reads the host as its modules load, so it's imported only once the host is in place.
  void import('./main');
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Pair />
    </StrictMode>,
  );
}
