import {promisify} from 'node:util';
import {crc32, deflateRaw} from 'node:zlib';

import {unzipSync, Zip, type ZipInputFile, zipSync} from 'fflate';

import {concat} from './pace';

const deflate = promisify(deflateRaw);

/** A bundle's files by their path inside it, always with forward slashes. */
export type BundleFiles = Map<string, Uint8Array>;

/** Files that compress to almost nothing are stored as they are, so images and zips aren't squeezed twice. */
const STORED = /\.(png|jpe?g|gif|webp|zip|gz|woff2?|mp4|pdf)$/i;

export function writeZip(files: BundleFiles): Uint8Array {
  return zipSync(zipTree(files));
}

/** A file's bytes as they're stored in the zip: compressed or not, and the checksum of what they were. */
interface Entry {
  data: Uint8Array;
  crc: number;
  compression: 0 | 8;
}

/**
 * Files already compressed, by their bytes: the same files are zipped once to tell the user the export's size, then
 * again with their note to save it.
 */
const compressed = new WeakMap<Uint8Array, Promise<Entry>>();

/**
 * `writeZip` with its files compressed off the main thread, so a big thread's export doesn't freeze the app. Node's
 * zlib compresses on its own threads and checksums natively; fflate's async `zip` still checksums every file, and
 * compresses the small ones, on the main thread.
 */
export async function writeZipAsync(files: BundleFiles): Promise<Uint8Array> {
  for (const path of files.keys()) checkEntryName(path);
  const entries = await Promise.all(
    [...files].map(async ([filename, bytes]) => ({
      filename,
      size: bytes.byteLength,
      ...(await entry(filename, bytes)),
    })),
  );

  const chunks: Uint8Array[] = [];
  let failed: Error | null = null;

  const zip = new Zip((err, chunk) => {
    if (err) failed ??= err;
    else chunks.push(chunk);
  });

  for (const {data, ...attributes} of entries) {
    const file: ZipInputFile = attributes;
    zip.add(file);
    // A bundle's files are read or encoded here, never shared memory.
    file.ondata?.(null, data as Uint8Array<ArrayBuffer>, true);
  }

  zip.end();
  if (failed) throw failed;

  return concat(chunks);
}

/**
 * How many bytes `writeZipAsync(files)` comes to, without building it: each file compressed (kept, so the zip built to
 * save it reuses them) plus the headers fflate's `Zip` writes around it. Saves holding a second copy of a big export
 * just to show its size.
 */
export async function zipSize(files: BundleFiles): Promise<number> {
  const encoder = new TextEncoder();
  for (const path of files.keys()) checkEntryName(path);
  // All at once, as `writeZipAsync` does: zlib compresses them side by side on its own threads.
  const sizes = await Promise.all(
    [...files].map(async ([path, bytes]) => {
      const {data} = await entry(path, bytes);
      const name = encoder.encode(path).byteLength;

      return (
        LOCAL_HEADER +
        DATA_DESCRIPTOR +
        CENTRAL_HEADER +
        2 * name +
        data.byteLength
      );
    }),
  );

  return sizes.reduce((sum, n) => sum + n, END_OF_CENTRAL_DIRECTORY);
}

/** Fixed parts of a streamed zip entry, before its name: see the ZIP spec, and `wzh` in fflate. */
const LOCAL_HEADER = 30;
const DATA_DESCRIPTOR = 16;
const CENTRAL_HEADER = 46;
const END_OF_CENTRAL_DIRECTORY = 22;

function entry(path: string, bytes: Uint8Array): Promise<Entry> {
  let done = compressed.get(bytes);
  if (done) return done;
  const store = STORED.test(path);

  done = (store ? Promise.resolve(bytes) : deflate(bytes, {level: 6})).then(
    data => ({
      data,
      crc: crc32(bytes),
      compression: store ? 0 : 8,
    }),
  );

  compressed.set(bytes, done);

  return done;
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
