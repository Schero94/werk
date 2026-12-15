import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import type {FeatureFlagId} from '@n8n-loop/protocol';

/**
 * What the desktop app starts with, released and dev builds alike, until the user changes a flag in Settings:
 * Cloud mode and Board off.
 */
export const DESKTOP_FLAG_DEFAULTS: Record<FeatureFlagId, boolean> = {
  cloud: false,
  board: false,
  scriptMode: false,
  todos: false,
  voiceControl: false,
};

/**
 * A feature flag as saved in the data folder's settings, else `fallback`. Main reads `server` before any host
 * exists; scripts and tests pick outright with `forced`: '1' or '0'.
 */
export function savedFlag(
  dataDir: string,
  id: string,
  fallback: boolean,
  forced?: string,
): boolean {
  if (forced === '1' || forced === '0') return forced === '1';

  try {
    const saved = JSON.parse(
      readFileSync(join(dataDir, 'settings.json'), 'utf8'),
    ) as {featureFlags?: unknown} | null;

    const flags = saved?.featureFlags;
    // Builds that kept flags as a list of the ids turned on, as the settings store reads them.
    if (Array.isArray(flags)) return flags.includes(id) || fallback;
    const on = (flags as Record<string, unknown> | undefined)?.[id];

    return typeof on === 'boolean' ? on : fallback;
  } catch {
    return fallback;
  }
}

/**
 * All resolved desktop feature flags as saved in `settings.json`, falling back to `DESKTOP_FLAG_DEFAULTS`.
 */
export function savedFeatureFlags(
  dataDir: string,
): Record<FeatureFlagId, boolean> {
  const out = {...DESKTOP_FLAG_DEFAULTS};

  for (const id of Object.keys(DESKTOP_FLAG_DEFAULTS) as FeatureFlagId[]) {
    out[id] = savedFlag(dataDir, id, DESKTOP_FLAG_DEFAULTS[id]);
  }

  return out;
}

/**
 * Whether the host runs in the local server process, keeping its data in the data folder's database, this launch:
 * on by default, overridable via `N8N_LOOP_SERVER` (or a legacy saved `server` flag).
 */
export function serverFlag(
  dataDir: string,
  forced = process.env.N8N_LOOP_SERVER,
): boolean {
  return savedFlag(dataDir, 'server', true, forced);
}
