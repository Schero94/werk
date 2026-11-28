import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import type {FeatureFlagId} from '@n8n-loop/protocol';

/**
 * What the desktop app starts with, released and dev builds alike, until the user changes a flag in Settings: the
 * local server on, so the app runs as the cloud will, and the cloud itself off until it's ready.
 */
export const DESKTOP_FLAG_DEFAULTS: Record<FeatureFlagId, boolean> = {
  server: true,
  cloud: false,
  account: false,
};

/**
 * A feature flag as saved in the data folder's settings, else `fallback`. Main needs the `server` flag before any host
 * exists, so it reads the file itself; a change in Settings applies at the next launch. Scripts and tests pick outright
 * with `forced`: '1' or '0'.
 */
export function savedFlag(
  dataDir: string,
  id: FeatureFlagId,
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
 * Whether the host runs in the local server process, keeping its data in the data folder's database, this launch: the
 * `server` flag, or N8N_LOOP_SERVER. Off, the host runs in main on files, as it always has.
 */
export function serverFlag(
  dataDir: string,
  forced = process.env.N8N_LOOP_SERVER,
): boolean {
  return savedFlag(dataDir, 'server', DESKTOP_FLAG_DEFAULTS.server, forced);
}
