import type {
  AppSettings,
  ProviderSummary,
} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

/** The app's settings, kept current as any client or the agent changes them. */
export function useSettings(): AppSettings | null {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  useEffect(() => {
    void host.getSettings().then(setSettings);

    return host.onSettingsChanged(setSettings);
  }, []);

  return settings;
}

/** The providers Rokura can save a key for. */
export function useProviders(): ProviderSummary[] {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  useEffect(() => {
    void host.getProviders().then(setProviders);
  }, []);

  return providers;
}
