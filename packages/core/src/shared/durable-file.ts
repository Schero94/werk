import {
  closeSync,
  fsyncSync,
  openSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import {dirname} from 'node:path';

/**
 * Replaces a file so that a crash or power cut leaves either the old contents or the new, never a mix: the data is
 * written to a temporary file beside it and flushed to disk, then renamed over the original. The file ends up with
 * `mode` (private by default) whether or not it existed before.
 */
export function writeFileAtomic(
  path: string,
  data: string | Uint8Array,
  mode = 0o600,
): void {
  const tmp = `${path}.${process.pid}.tmp`;

  try {
    const fd = openSync(tmp, 'w', mode);

    try {
      if (typeof data === 'string') {
        writeSync(fd, data);
      } else {
        let offset = 0;

        while (offset < data.byteLength) {
          offset += writeSync(fd, data, offset);
        }
      }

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
