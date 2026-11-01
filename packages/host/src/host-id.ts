import {randomUUID} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

/**
 * This host's stable id, made once and kept in its data folder. Threads record which host owns them, so that later
 * only one host at a time writes to a thread.
 */
export function hostId(dataDir: string): string {
  const file = join(dataDir, 'host-id');

  try {
    const id = readFileSync(file, 'utf8').trim();
    if (/^[\w-]{8,100}$/.test(id)) return id;
  } catch {}

  const id = `host_${randomUUID()}`;
  mkdirSync(dataDir, {recursive: true});
  writeFileSync(file, id, {mode: 0o600});

  return id;
}
