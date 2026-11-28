import type {IncomingMessage, ServerResponse} from 'node:http';

import {
  API_VERSION_HEADER,
  HOST_API_VERSION,
} from '@n8n-loop/protocol/host-api/wire';

/** Largest request body accepted: attachments travel inside calls. */
const MAX_BODY = 25 * 1024 * 1024;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    [API_VERSION_HEADER]: String(HOST_API_VERSION),
  });

  res.end(text);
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

async function readBody(
  req: IncomingMessage,
  maxBytes = MAX_BODY,
): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Request too large.');
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

export async function readJson(
  req: IncomingMessage,
  maxBytes = MAX_BODY,
): Promise<unknown> {
  const text = await readBody(req, maxBytes);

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
