import {type BlobMeta, type BlobStore, normalizeBlobKey} from './blob-store';

/**
 * Minimal Google Cloud Storage `BlobStore` using the GCS JSON API + GCE/Cloud Run metadata server (or a static bearer
 * token in tests / `GCS_ACCESS_TOKEN`). Zero GCP SDK dependency so `packages/host` stays cloud-agnostic and lightweight.
 *
 * Authentication order:
 * 1. Explicit `getAccessToken` callback (used in tests or custom auth).
 * 2. GCE / Cloud Run metadata server (`http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token`).
 */
export interface GcsBlobStoreOptions {
  /** GCS bucket name (e.g. `n8n-loop-prod-blobs`). */
  bucket: string;
  /** Optional base URL for the GCS JSON API (defaults to `https://storage.googleapis.com`, overridable for mocks/emulators). */
  apiBaseUrl?: string;
  /** Optional access token provider; defaults to the GCE/Cloud Run metadata server. */
  getAccessToken?: () => Promise<string>;
}

const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

export class GcsBlobStore implements BlobStore {
  private readonly apiBase: string;
  private readonly tokenProvider: () => Promise<string>;
  private cachedToken?: {token: string; expiresAt: number};

  constructor(private readonly options: GcsBlobStoreOptions) {
    if (!options.bucket || !/^[a-z0-9._-]+$/i.test(options.bucket)) {
      throw new Error(`Invalid GCS bucket name "${options.bucket}".`);
    }

    this.apiBase = (
      options.apiBaseUrl ?? 'https://storage.googleapis.com'
    ).replace(/\/$/, '');

    this.tokenProvider =
      options.getAccessToken ?? (() => this.fetchMetadataToken());
  }

  private async fetchMetadataToken(): Promise<string> {
    const now = Date.now();

    if (this.cachedToken && this.cachedToken.expiresAt - 60_000 > now) {
      return this.cachedToken.token;
    }

    const res = await fetch(METADATA_TOKEN_URL, {
      headers: {'Metadata-Flavor': 'Google'},
    });

    if (!res.ok) {
      throw new Error(
        `Could not fetch GCE metadata access token (${res.status}).`,
      );
    }

    const data = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };

    this.cachedToken = {
      token: data.access_token,
      expiresAt: now + data.expires_in * 1000,
    };

    return data.access_token;
  }

  private async authHeaders(
    extra: Record<string, string> = {},
  ): Promise<Record<string, string>> {
    const token = await this.tokenProvider();

    return {
      authorization: `Bearer ${token}`,
      ...extra,
    };
  }

  private objectUrl(key: string): string {
    const encoded = encodeURIComponent(normalizeBlobKey(key));

    return `${this.apiBase}/storage/v1/b/${encodeURIComponent(this.options.bucket)}/o/${encoded}`;
  }

  async get(key: string): Promise<Buffer | undefined> {
    const res = await fetch(`${this.objectUrl(key)}?alt=media`, {
      headers: await this.authHeaders(),
    });

    if (res.status === 404) return undefined;

    if (!res.ok) {
      throw new Error(`GCS get(${key}) failed (${res.status}).`);
    }

    return Buffer.from(await res.arrayBuffer());
  }

  async put(
    key: string,
    bytes: Uint8Array,
    contentType = 'application/octet-stream',
  ): Promise<void> {
    const clean = normalizeBlobKey(key);
    const url = `${this.apiBase}/upload/storage/v1/b/${encodeURIComponent(this.options.bucket)}/o?uploadType=media&name=${encodeURIComponent(clean)}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: await this.authHeaders({'content-type': contentType}),
      body: Buffer.from(bytes),
    });

    if (!res.ok) {
      throw new Error(`GCS put(${key}) failed (${res.status}).`);
    }
  }

  async delete(key: string): Promise<void> {
    const res = await fetch(this.objectUrl(key), {
      method: 'DELETE',
      headers: await this.authHeaders(),
    });

    if (res.status === 404) return;

    if (!res.ok) {
      throw new Error(`GCS delete(${key}) failed (${res.status}).`);
    }
  }

  async list(prefix: string): Promise<string[]> {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '');
    const results: string[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams();
      if (clean) params.set('prefix', clean);
      if (pageToken) params.set('pageToken', pageToken);
      params.set('fields', 'nextPageToken,items(name)');

      const url = `${this.apiBase}/storage/v1/b/${encodeURIComponent(this.options.bucket)}/o?${params.toString()}`;
      const res = await fetch(url, {headers: await this.authHeaders()});

      if (!res.ok) {
        throw new Error(`GCS list(${prefix}) failed (${res.status}).`);
      }

      const body = (await res.json()) as {
        items?: {name: string}[];
        nextPageToken?: string;
      };

      for (const item of body.items ?? []) results.push(item.name);
      pageToken = body.nextPageToken;
    } while (pageToken);

    return results.sort();
  }

  async listMeta(prefix: string): Promise<BlobMeta[]> {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '');
    const results: BlobMeta[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams();
      if (clean) params.set('prefix', clean);
      if (pageToken) params.set('pageToken', pageToken);
      params.set('fields', 'nextPageToken,items(name,size,md5Hash)');

      const url = `${this.apiBase}/storage/v1/b/${encodeURIComponent(this.options.bucket)}/o?${params.toString()}`;
      const res = await fetch(url, {headers: await this.authHeaders()});

      if (!res.ok) {
        throw new Error(`GCS listMeta(${prefix}) failed (${res.status}).`);
      }

      const body = (await res.json()) as {
        items?: {name: string; size?: string; md5Hash?: string}[];
        nextPageToken?: string;
      };

      for (const item of body.items ?? []) {
        const size = item.size !== undefined ? Number(item.size) : 0;
        const md5 = item.md5Hash
          ? Buffer.from(item.md5Hash, 'base64').toString('hex')
          : undefined;

        results.push({
          key: item.name,
          size: Number.isFinite(size) ? size : 0,
          ...(md5 && {md5}),
        });
      }

      pageToken = body.nextPageToken;
    } while (pageToken);

    return results.sort((a, b) => {
      if (a.key < b.key) return -1;

      return a.key > b.key ? 1 : 0;
    });
  }

  async deletePrefix(prefix: string): Promise<void> {
    const keys = await this.list(prefix);
    // Delete in small parallel batches to stay friendly to GCS rate limits.
    const BATCH = 16;

    for (let i = 0; i < keys.length; i += BATCH) {
      await Promise.all(keys.slice(i, i + BATCH).map(k => this.delete(k)));
    }
  }
}
