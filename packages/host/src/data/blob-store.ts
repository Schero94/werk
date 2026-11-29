import {createHash} from 'node:crypto';
import {mkdir, readdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {dirname, join, posix, resolve, sep} from 'node:path';

/** Metadata for one stored blob returned by `BlobStore.listMeta`. */
export interface BlobMeta {
  key: string;
  size: number;
  /** Lowercase hex MD5 digest when cheaply available from the store (e.g. GCS `md5Hash`). */
  md5?: string;
  /** Lowercase hex SHA-256 digest when available. */
  sha256?: string;
}

/**
 * Binary blobs (thread attachments, saved preview bundles, code guides, staged files) keyed by POSIX-style relative
 * paths such as `threads/<id>/<file>` or `threads/<id>/previews/<key>/index.html`.
 *
 * The local adapter (`FileBlobStore`) maps keys straight onto the data folder; cloud adapters (`GcsBlobStore`, or
 * S3/Azure later) store the same keys in an object bucket so the cloud host container stays stateless.
 */
export interface BlobStore {
  /** Reads the blob at `key`, or `undefined` when it doesn't exist. */
  get(key: string): Promise<Buffer | undefined>;
  /** Writes (or overwrites) the blob at `key`. */
  put(key: string, bytes: Uint8Array, contentType?: string): Promise<void>;
  /** Deletes the blob at `key`; succeeds silently if it didn't exist. */
  delete(key: string): Promise<void>;
  /** Lists all keys under `prefix` (sorted). */
  list(prefix: string): Promise<string[]>;
  /** Lists all blobs under `prefix` with size and digest metadata (sorted by key) without downloading contents. */
  listMeta?(prefix: string): Promise<BlobMeta[]>;
  /** Deletes every blob whose key starts with `prefix`. */
  deletePrefix(prefix: string): Promise<void>;
}

/** Normalizes and validates a blob key so it can never escape its root or bucket prefix. */
export function normalizeBlobKey(key: string): string {
  const cleaned = key.replaceAll('\\', '/').replace(/^\/+/, '');
  const normalized = posix.normalize(cleaned);

  if (
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../')
  ) {
    throw new Error(`Invalid blob key "${key}".`);
  }

  return normalized;
}

/** Local filesystem `BlobStore` rooted at `rootDir`. */
export class FileBlobStore implements BlobStore {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
  }

  private pathFor(key: string): string {
    const clean = normalizeBlobKey(key);
    const full = resolve(this.root, clean);

    if (full !== this.root && !full.startsWith(this.root + sep)) {
      throw new Error(`Blob key "${key}" escapes root.`);
    }

    return full;
  }

  async get(key: string): Promise<Buffer | undefined> {
    try {
      return await readFile(this.pathFor(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const full = this.pathFor(key);
    await mkdir(dirname(full), {recursive: true});
    await writeFile(full, bytes);
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), {force: true});
  }

  async list(prefix: string): Promise<string[]> {
    const cleanPrefix = prefix.replaceAll('\\', '/').replace(/^\/+/, '');
    const results: string[] = [];

    const walk = async (dir: string, relBase: string): Promise<void> => {
      let entries;

      try {
        entries = await readdir(dir, {withFileTypes: true});
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }

      for (const entry of entries) {
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        const full = join(dir, entry.name);

        if (entry.isDirectory()) {
          await walk(full, rel);
        } else if (entry.isFile()) {
          if (!cleanPrefix || rel.startsWith(cleanPrefix)) results.push(rel);
        }
      }
    };

    const startDir = cleanPrefix
      ? resolve(this.root, cleanPrefix.replace(/\/$/, ''))
      : this.root;

    const info = await stat(startDir).catch(() => null);

    if (info?.isDirectory()) {
      await walk(startDir, cleanPrefix.replace(/\/$/, ''));
    } else if (info?.isFile()) {
      results.push(cleanPrefix.replace(/\/$/, ''));
    } else {
      // Prefix may match a partial filename; walk the parent directory.
      const parentRel = cleanPrefix.includes('/')
        ? cleanPrefix.slice(0, cleanPrefix.lastIndexOf('/'))
        : '';

      const parentDir = parentRel ? resolve(this.root, parentRel) : this.root;
      await walk(parentDir, parentRel);
    }

    return results.sort();
  }

  async deletePrefix(prefix: string): Promise<void> {
    const cleanPrefix = prefix.replaceAll('\\', '/').replace(/^\/+/, '');

    if (!cleanPrefix) return;
    const keys = await this.list(cleanPrefix);
    await Promise.all(keys.map(k => this.delete(k)));

    // Also remove the directory itself if `prefix` named one.
    const dir = resolve(this.root, cleanPrefix.replace(/\/$/, ''));

    if (dir !== this.root && dir.startsWith(this.root + sep)) {
      await rm(dir, {recursive: true, force: true}).catch(() => {});
    }
  }
}

/** In-memory `BlobStore` for tests. */
export class MemoryBlobStore implements BlobStore {
  private readonly items = new Map<string, Buffer>();

  async get(key: string): Promise<Buffer | undefined> {
    const buf = this.items.get(normalizeBlobKey(key));

    return buf ? Buffer.from(buf) : undefined;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.items.set(normalizeBlobKey(key), Buffer.from(bytes));
  }

  async delete(key: string): Promise<void> {
    this.items.delete(normalizeBlobKey(key));
  }

  async list(prefix: string): Promise<string[]> {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '');

    return [...this.items.keys()]
      .filter(k => !clean || k.startsWith(clean))
      .sort();
  }

  async listMeta(prefix: string): Promise<BlobMeta[]> {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '');

    return [...this.items.entries()]
      .filter(([k]) => !clean || k.startsWith(clean))
      .sort(([a], [b]) => {
        if (a < b) return -1;

        return a > b ? 1 : 0;
      })
      .map(([key, buf]) => ({
        key,
        size: buf.byteLength,
        md5: createHash('md5').update(buf).digest('hex'),
        sha256: createHash('sha256').update(buf).digest('hex'),
      }));
  }

  async deletePrefix(prefix: string): Promise<void> {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '');
    if (!clean) return;

    for (const k of this.items.keys()) {
      if (k.startsWith(clean)) this.items.delete(k);
    }
  }
}

/**
 * Wraps a `BlobStore` so every key lives under `prefix/` (e.g. `accounts/<accountId>`), isolating one account's blobs
 * from another's in a shared bucket.
 */
export class PrefixedBlobStore implements BlobStore {
  private readonly prefix: string;
  readonly listMeta?: (prefix: string) => Promise<BlobMeta[]>;

  constructor(
    private readonly inner: BlobStore,
    prefix: string,
  ) {
    this.prefix = normalizeBlobKey(prefix).replace(/\/$/, '');

    if (inner.listMeta) {
      const innerListMeta = inner.listMeta.bind(inner);
      const head = `${this.prefix}/`;

      this.listMeta = async (p: string): Promise<BlobMeta[]> => {
        const found = await innerListMeta(this.qualifyPrefix(p));

        return found.map(item => ({
          ...item,
          key: item.key.startsWith(head)
            ? item.key.slice(head.length)
            : item.key,
        }));
      };
    }
  }

  private qualify(key: string): string {
    return `${this.prefix}/${normalizeBlobKey(key)}`;
  }

  private qualifyPrefix(prefix: string): string {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '');

    return clean ? `${this.prefix}/${clean}` : `${this.prefix}/`;
  }

  get(key: string): Promise<Buffer | undefined> {
    return this.inner.get(this.qualify(key));
  }

  put(key: string, bytes: Uint8Array, contentType?: string): Promise<void> {
    return this.inner.put(this.qualify(key), bytes, contentType);
  }

  delete(key: string): Promise<void> {
    return this.inner.delete(this.qualify(key));
  }

  async list(prefix: string): Promise<string[]> {
    const found = await this.inner.list(this.qualifyPrefix(prefix));
    const head = `${this.prefix}/`;

    return found.map(k => (k.startsWith(head) ? k.slice(head.length) : k));
  }

  deletePrefix(prefix: string): Promise<void> {
    return this.inner.deletePrefix(this.qualifyPrefix(prefix));
  }
}
