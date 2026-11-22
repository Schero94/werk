import {readFileSync} from 'node:fs';
import {join} from 'node:path';

/**
 * Whether the host runs in the local server process this launch: the `server` feature flag as saved in the data
 * folder's settings, else `fallback` (on in the dev build, which starts with every flag on). Main needs it before any
 * host exists, so it reads the file itself; a change in Settings applies at the next launch.
 */
export function serverFlag(
  dataDir: string,
  fallback: boolean,
  forced = process.env.N8N_LOOP_SERVER,
): boolean {
  // Scripts and tests pick the mode outright: N8N_LOOP_SERVER=1 or 0.
  if (forced === '1' || forced === '0') return forced === '1';

  try {
    const saved = JSON.parse(
      readFileSync(join(dataDir, 'settings.json'), 'utf8'),
    ) as {featureFlags?: Record<string, unknown>} | null;

    const on = saved?.featureFlags?.server;

    return typeof on === 'boolean' ? on : fallback;
  } catch {
    return fallback;
  }
}
