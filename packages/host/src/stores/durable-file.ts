import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import {dirname} from 'node:path';

/**
 * Replaces a file so that a crash or power cut leaves either the old contents or the new, never a mix: the data is
 * written to a temporary file beside it and flushed to disk, then renamed over the original.
 */
export function writeFileAtomic(path: string, data: string): void {
  const tmp = `${path}.${process.pid}.tmp`;

  try {
    const fd = openSync(tmp, 'w', 0o600);

    try {
      writeSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }

    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, {force: true});
    throw err;
  }

  syncDir(dirname(path));
}

/** Adds a line to a log file and flushes it to disk before returning. */
export function appendLineDurable(path: string, line: string): void {
  const fd = openSync(path, 'a', 0o600);

  try {
    writeSync(fd, `${line}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * The parsed lines of a log written with `appendLineDurable`. A crash can cut the last line short; it and anything after
 * it are dropped, since nothing written later can be trusted to follow on from what was lost.
 */
export function readLines<T>(path: string): T[] {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }

  const out: T[] = [];

  for (const line of text.split('\n')) {
    if (!line) continue;

    try {
      out.push(JSON.parse(line) as T);
    } catch {
      break;
    }
  }

  return out;
}

/** Makes a rename in the folder durable too. Not every platform can open a folder, so failing is fine. */
function syncDir(dir: string): void {
  try {
    const fd = openSync(dir, 'r');

    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {}
}
