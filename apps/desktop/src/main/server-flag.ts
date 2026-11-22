import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import type {FeatureFlagId} from '@n8n-loop/protocol';

/**
 * A feature flag as saved in the data folder's settings, else `fallback` (on in the dev build, which starts with every
 * flag on). Main needs the `server` flag before any host exists, so it reads the file itself; a change
 * in Settings applies at the next launch. Scripts and tests pick outright with `forced`: '1' or '0'.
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
    ) as {featureFlags?: Record<string, unknown>} | null;

    const on = saved?.featureFlags?.[id];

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
  fallback: boolean,
  forced = process.env.N8N_LOOP_SERVER,
): boolean {
  return savedFlag(dataDir, 'server', fallback, forced);
}
