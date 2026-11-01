import type {AppSettings, ProviderSummary} from '@shared/types';
import {useEffect, useState} from 'react';

/** The app's settings, kept current as any client or the agent changes them. */
export function useSettings(): AppSettings | null {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  useEffect(() => {
    void window.rokura.getSettings().then(setSettings);

    return window.rokura.onSettingsChanged(setSettings);
  }, []);

  return settings;
}

/** The providers Rokura can save a key for. */
export function useProviders(): ProviderSummary[] {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  useEffect(() => {
    void window.rokura.getProviders().then(setProviders);
  }, []);

  return providers;
}
