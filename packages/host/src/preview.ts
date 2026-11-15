import {createReadStream, existsSync} from 'node:fs';
import {readFile, stat} from 'node:fs/promises';
import {basename, extname, join, normalize} from 'node:path';
import {Readable} from 'node:stream';

import {
  ATTACHMENT_KEY,
  DESKTOP_WIDTH,
  fileView,
  KIT_HOST,
  PREVIEW_SCHEME,
  THUMB_PATH,
} from '@n8n-loop/protocol/host-api/preview';

import {kitAsset} from './canvas-assets';
import {CONTENT_TYPES, injectScript, isInside} from './preview-files';

/** Captures a page as a PNG, cached at `cache`; null when it can't. Only the desktop app can. */
export type PageThumbnailer = (opts: {
  url: string;
  cache: string;
  width: number;
}) => Promise<Buffer | null>;

const HOST =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{16})$/;

// Pages post their height, errors and unhandled Escape presses to the app; the frame has no other way out.
const REPORTER = `(() => {
  const post = (msg) => parent.postMessage({ source: "rokura-preview", ...msg }, "*");
  // Kept in the page too, for show_page's check (canvas-check.ts), which reads it once the page has loaded.
  const report = (window.__pageReport = { errors: [], failed: [], blocked: [] });
  const keep = (list, item) => list.length < 50 && list.push(item);
  window.__rokuraReport = (e) => {
    const message = String(e?.message ?? e);
    keep(report.errors, message);
    post({ type: "error", message });
  };
  addEventListener("error", (e) => {
    const el = e.target;
    // A file that didn't load fires on its element, not the window, and doesn't bubble: caught on the way down.
    if (el && el !== window && (el.src || el.href)) return keep(report.failed, el.src || el.href);
    window.__rokuraReport(e.error ?? e.message);
  }, true);
  addEventListener("unhandledrejection", (e) => window.__rokuraReport(e.reason));
  addEventListener("securitypolicyviolation", (e) => keep(report.blocked, e.blockedURI || e.violatedDirective));
  const consoleError = console.error;
  console.error = (...args) => {
    keep(report.errors, args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(" ").slice(0, 500));
    consoleError.apply(console, args);
  };
  // Keys go to the frame once it has focus; pass Escape on unless the page used it (closing its own menu, say).
  // Caught first, so a page that stops the event still passes it on; whether it handled it is known once it's dispatched.
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") setTimeout(() => e.defaultPrevented || post({ type: "escape" }));
  }, true);
  // The height of what the page holds, not of its frame, so a frame sized to it can shrink as well as grow.
  addEventListener("DOMContentLoaded", () => {
    const body = document.body;
    const measure = () => {
      const style = getComputedStyle(body);
      post({ type: "height", height: Math.ceil(body.getBoundingClientRect().height + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0)) });
    };
    new ResizeObserver(measure).observe(body);
  });
  // Chromium lets a frame's scrollIntoView and focus scroll the app around it too, so a page that scrolls to something
  // (a transcript following its last message, say) drags the chat to the preview and fights the chat's own scrolling.
  // Keep the page's scrolling inside its frame: scroll each of its own scroll containers, never past its viewport.
  const scrollIntoView = Element.prototype.scrollIntoView;
  const scrolls = (el) => {
    const style = getComputedStyle(el);
    return /auto|scroll|overlay/.test(style.overflowX + style.overflowY);
  };
  Element.prototype.scrollIntoView = function (arg) {
    const opts =
      arg && typeof arg === "object" ? arg : { block: arg === false ? "end" : "start", inline: "nearest" };
    scrollIntoView.call(this, { ...opts, container: "nearest" });
    for (let el = this.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (scrolls(el)) scrollIntoView.call(el, { ...opts, container: "nearest" });
    }
  };
  Element.prototype.scrollIntoViewIfNeeded = function () {
    this.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (opts) {
    focus.call(this, { ...opts, preventScroll: true });
    if (!opts?.preventScroll) this.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  // The sandbox's opaque origin makes localStorage and sessionStorage throw; give the page in-memory ones instead.
  const memoryStorage = () => {
    const items = new Map();
    return {
      get length() { return items.size; },
      key: (i) => [...items.keys()][i] ?? null,
      getItem: (k) => (items.has(String(k)) ? items.get(String(k)) : null),
      setItem: (k, v) => void items.set(String(k), String(v)),
      removeItem: (k) => void items.delete(String(k)),
      clear: () => items.clear(),
    };
  };
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      window[name];
    } catch {
      Object.defineProperty(window, name, { value: memoryStorage(), configurable: true });
    }
  }
})();`;

// Pages may load what's in their own preview, and nothing from the network.
const CSP = `default-src ${PREVIEW_SCHEME}: data: blob: 'unsafe-inline' 'unsafe-eval'`;

const ATTACHMENT_HOST = new RegExp(
  `^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.${ATTACHMENT_KEY}$`,
);

/** An HTML file the user sent or is sending, sandboxed like a preview. */
const pageResponse = (html: string): Response =>
  new Response(injectScript(html, REPORTER), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': CSP,
      'cache-control': 'no-store',
    },
  });

/**
 * A PDF, video, audio or SVG file, from disk or memory. Byte ranges are honoured, so video and audio can seek. PDFs
 * get no CSP, since their viewer is Chromium's own page and a PDF runs no code; an SVG gets one that stops any script
 * in it should it be opened as a page.
 */
async function fileResponse(
  req: Request,
  source: {path: string} | {bytes: Uint8Array},
  type: string,
): Promise<Response> {
  const size =
    'bytes' in source
      ? source.bytes.byteLength
      : await stat(source.path).then(
          s => (s.isFile() ? s.size : null),
          () => null,
        );

  if (size === null)
    return new Response('This file is no longer there.', {status: 404});

  const headers: Record<string, string> = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    ...(type === 'image/svg+xml'
      ? {
          'content-security-policy':
            "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        }
      : {}),
  };

  let start = 0;
  let end = size - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');

  if (range && (range[1] || range[2])) {
    // "bytes=-500" is the last 500 bytes; "bytes=100-" runs to the end.
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else start = Math.max(0, size - Number(range[2]));

    if (start > end || start >= size)
      return new Response(null, {
        status: 416,
        headers: {'content-range': `bytes */${size}`},
      });
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }

  headers['content-length'] = String(size === 0 ? 0 : end - start + 1);
  const status = headers['content-range'] ? 206 : 200;
  if (size === 0) return new Response(null, {status, headers});

  const body =
    'bytes' in source
      ? source.bytes.slice(start, end + 1)
      : (Readable.toWeb(
          createReadStream(source.path, {start, end}),
        ) as ReadableStream<Uint8Array>);

  return new Response(body, {status, headers});
}

/**
 * An attached file of a thread, as `rokura-preview://<threadId>.attachments/<id>`: an HTML page sandboxed like a
 * preview, or a PDF, video, audio or SVG file for Chromium to show (see fileView).
 */
async function serveAttachment(
  req: Request,
  dir: string,
  url: URL,
): Promise<Response> {
  let id: string;

  try {
    id = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return new Response(null, {status: 400});
  }

  const view = fileView(id);
  if (!id || basename(id) !== id || !view || view.kind === 'text')
    return new Response(null, {status: 404});

  if (view.kind !== 'page')
    return fileResponse(req, {path: join(dir, id)}, view.type);
  const body = await readFile(join(dir, id)).catch(() => null);
  if (!body)
    return new Response('This attachment is no longer there.', {status: 404});

  return pageResponse(body.toString('utf8'));
}

/**
 * Files shown before they're part of a thread, each under a random name: HTML pages and other files the user is about
 * to send, held in memory, and project files opened in a tab, read from disk when they're asked for.
 */
type Staged =
  | {html: string}
  | {type: string; bytes: Uint8Array}
  | {type: string; path: string};

const staged = new Map<string, Staged>();
const MAX_STAGED = 30;
const PENDING_HOST = `pending.${ATTACHMENT_KEY}`;

function stage(file: Staged): string {
  const key = crypto.randomUUID();
  staged.set(key, file);
  while (staged.size > MAX_STAGED) staged.delete(staged.keys().next().value!);

  return `${PREVIEW_SCHEME}://${PENDING_HOST}/${key}`;
}

/** Holds a not-yet-sent HTML file and returns where it's served, sandboxed like an attachment. */
export const stagePendingPage = (html: string): string => stage({html});

/** Holds a not-yet-sent PDF, video or audio file and returns where it's served; null for any other kind of file. */
export function stagePendingFile(
  name: string,
  bytes: Uint8Array,
): string | null {
  const view = fileView(name);
  if (!view || !['pdf', 'video', 'audio'].includes(view.kind)) return null;

  return stage({type: view.type, bytes});
}

/** Serves a project file (a PDF, video or audio file) from disk, and returns where; null for any other kind of file. */
export function stageLocalFile(path: string): string | null {
  const view = fileView(path);
  if (!view || !['pdf', 'video', 'audio'].includes(view.kind)) return null;

  return stage({type: view.type, path});
}

function serveStaged(req: Request, url: URL): Promise<Response> | Response {
  const file = staged.get(url.pathname.slice(1));
  if (!file)
    return new Response('This file is no longer there.', {status: 404});
  if ('html' in file) return pageResponse(file.html);

  return fileResponse(req, file, file.type);
}

/** The kit's shared files, the same for every page; cacheable, and readable by fonts and scripts on opaque origins. */
async function serveKit(url: URL, kitDir?: string): Promise<Response> {
  const asset = await kitAsset(url.pathname.slice(1), kitDir);
  if (!asset) return new Response(null, {status: 404});

  return new Response(new Uint8Array(asset.body), {
    headers: {
      'content-type': asset.type,
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=86400',
    },
  });
}

/**
 * Serves the files of saved previews, each from its own host, as `rokura-preview://` requests. A plain fetch handler, so
 * the desktop app serves it through Electron's protocol and a headless host could serve it over HTTP. `kitDir` is
 * where an installed app ships the design kit's files (canvas-assets.ts).
 */
export function previewHandler(
  threadDir: (threadId: string) => string,
  thumbnail?: PageThumbnailer,
  kitDir?: string,
): (req: Request) => Promise<Response> {
  return async req => {
    const url = new URL(req.url);
    if (url.hostname === KIT_HOST) return serveKit(url, kitDir);
    if (url.hostname === PENDING_HOST) return serveStaged(req, url);
    const attached = ATTACHMENT_HOST.exec(url.hostname);
    if (attached) return serveAttachment(req, threadDir(attached[1]!), url);
    const host = HOST.exec(url.hostname);
    if (!host) return new Response(null, {status: 404});
    const root = join(threadDir(host[1]!), 'previews', host[2]!);
    let path: string;

    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return new Response(null, {status: 400});
    }

    if (path.startsWith(THUMB_PATH)) {
      if (!thumbnail) return new Response(null, {status: 404});
      const page = join(root, normalize(path.slice(THUMB_PATH.length)));
      if (!isInside(root, page) || !/\.html?$/i.test(page) || !existsSync(page))
        return new Response(null, {status: 404});
      const width = Math.round(
        Math.min(
          1600,
          Math.max(160, Number(url.searchParams.get('w')) || DESKTOP_WIDTH),
        ),
      );

      const rel = normalize(path.slice(THUMB_PATH.length)).replace(
        /^[/\\]+/,
        '',
      );

      const png = await thumbnail({
        url: `${url.protocol}//${url.host}/${rel.split(/[/\\]/).map(encodeURIComponent).join('/')}`,
        cache: join(`${root}.thumbs`, `${rel}.${width}.png`),
        width,
      });

      if (!png) return new Response(null, {status: 404});

      return new Response(new Uint8Array(png), {
        headers: {'content-type': 'image/png', 'cache-control': 'no-cache'},
      });
    }

    if (path.endsWith('/')) path += 'index.html';
    const file = join(root, normalize(path));
    if (!isInside(root, file)) return new Response(null, {status: 404});
    const body = await readFile(file).catch(() => null);
    if (!body) return new Response('Not found in this preview.', {status: 404});
    const type =
      CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';

    const headers = {
      'content-type': type,
      'content-security-policy': CSP,
      // Pages have opaque origins in their sandbox, and module scripts load with CORS.
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    };

    if (type.startsWith('text/html'))
      return new Response(injectScript(body.toString('utf8'), REPORTER), {
        headers,
      });

    return new Response(new Uint8Array(body), {headers});
  };
}
