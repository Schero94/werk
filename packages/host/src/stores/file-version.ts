import {statSync} from 'node:fs';

/** Changes whenever the file is written, by this or another running copy of the app; 0 if it doesn't exist. */
export function fileVersion(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}
