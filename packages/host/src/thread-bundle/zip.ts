import {unzipSync, zip, zipSync} from 'fflate';

/** A bundle's files by their path inside it, always with forward slashes. */
export type BundleFiles = Map<string, Uint8Array>;

/** Files that compress to almost nothing are stored as they are, so images and zips aren't squeezed twice. */
const STORED = /\.(png|jpe?g|gif|webp|zip|gz|woff2?|mp4|pdf)$/i;

export function writeZip(files: BundleFiles): Uint8Array {
  return zipSync(zipTree(files));
}

/** `writeZip` compressed off the main thread, so a big thread's export doesn't freeze the app. */
export function writeZipAsync(files: BundleFiles): Promise<Uint8Array> {
  const tree = zipTree(files);

  return new Promise((resolve, reject) =>
    zip(tree, (err, data) => (err ? reject(err) : resolve(data))),
  );
}

function zipTree(files: BundleFiles) {
  const tree: Record<string, [Uint8Array, {level: 0 | 6}]> = {};

  for (const [path, bytes] of files) {
    checkEntryName(path);
    tree[path] = [bytes, {level: STORED.test(path) ? 0 : 6}];
  }

  return tree;
}

/** The zip's files; throws when it isn't a zip, or an entry would land outside the folder it's unpacked into. */
export function readZip(bytes: Uint8Array): BundleFiles {
  let tree: Record<string, Uint8Array>;

  try {
    tree = unzipSync(bytes);
  } catch {
    throw new Error("This file isn't a thread export.");
  }

  const files: BundleFiles = new Map();

  for (const [path, data] of Object.entries(tree)) {
    // Folder entries carry nothing.
    if (path.endsWith('/')) continue;
    checkEntryName(path);
    files.set(path, data);
  }

  return files;
}

/** Refuses names that could escape the folder they're written under: absolute, `..`, backslashes or drive letters. */
export function checkEntryName(path: string): void {
  const bad =
    !path ||
    path.length > 1024 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    /^[A-Za-z]:/.test(path) ||
    path.split('/').some(part => part === '..' || part === '.' || !part);

  if (bad) throw new Error(`The export contains an unsafe file name: ${path}`);
}
