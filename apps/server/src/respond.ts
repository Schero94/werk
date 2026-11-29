import type {IncomingMessage, ServerResponse} from 'node:http';
import {gunzipSync, gzipSync} from 'node:zlib';

import {
  API_VERSION_HEADER,
  HOST_API_VERSION,
} from '@n8n-loop/protocol/host-api/wire';

/** Largest request body accepted: attachments travel inside calls. */
const MAX_BODY = 25 * 1024 * 1024;
/** Minimum JSON response size before applying gzip compression. */
const GZIP_THRESHOLD = 1024;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  req?: IncomingMessage,
): void {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const acceptEncoding = String(req?.headers['accept-encoding'] ?? '');
  const useGzip =
    raw.length >= GZIP_THRESHOLD && /\bgzip\b/i.test(acceptEncoding);

  const payload = useGzip ? gzipSync(raw, {level: 6}) : raw;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    [API_VERSION_HEADER]: String(HOST_API_VERSION),
  };

  if (useGzip) {
    headers['content-encoding'] = 'gzip';
    headers.vary = 'accept-encoding';
  }

  res.writeHead(status, headers);
  res.end(payload);
}

export function sendHtml(res: ServerResponse, status: number, html: string) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
  });

  res.end(html);
}

export function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, {location, 'cache-control': 'no-store'});
  res.end();
}

export async function readRawBody(
  req: IncomingMessage,
  maxBytes = MAX_BODY,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Request too large.');
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

async function readBody(
  req: IncomingMessage,
  maxBytes = MAX_BODY,
  maxInflatedBytes = maxBytes,
): Promise<string> {
  const raw = await readRawBody(req, maxBytes);
  const encoding = String(req.headers['content-encoding'] ?? '')
    .trim()
    .toLowerCase();

  if (encoding === 'gzip') {
    try {
      const inflated = gunzipSync(raw, {maxOutputLength: maxInflatedBytes});

      return inflated.toString('utf8');
    } catch (err) {
      const code = (err as {code?: string}).code;

      if (code === 'ERR_BUFFER_TOO_LARGE') {
        throw new HttpError(413, 'Request too large.');
      }

      throw new HttpError(400, 'Invalid gzip body.');
    }
  }

  return raw.toString('utf8');
}

export async function readJson(
  req: IncomingMessage,
  maxBytes = MAX_BODY,
  maxInflatedBytes = maxBytes,
): Promise<unknown> {
  const text = await readBody(req, maxBytes, maxInflatedBytes);

  try {
    return JSON.parse(text || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON.');
  }
}

export async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  return new URLSearchParams(await readBody(req));
}

export const bearer = (req: IncomingMessage) =>
  /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];

/** Cookie carrying the session token for `/_preview/` requests (iframes and images can't set Authorization). */
export const PREVIEW_COOKIE = 'rokura_preview';

export function cookieValue(
  req: IncomingMessage,
  name: string,
): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;

  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;

    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }

  return undefined;
}

/** Sets or clears the preview auth cookie, scoped to `/_preview/` so it isn't sent to `/api/`. */
export function previewCookieHeader(
  req: IncomingMessage,
  token: string | null,
): string {
  const secure =
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean((req.socket as {encrypted?: boolean}).encrypted);

  const attrs = [
    `${PREVIEW_COOKIE}=${token ? encodeURIComponent(token) : ''}`,
    'Path=/_preview',
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
    ...(token ? [] : ['Max-Age=0']),
  ];

  return attrs.join('; ');
}
