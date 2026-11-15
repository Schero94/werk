import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {basename, extname, join, normalize} from 'node:path';

import {
  ATTACHMENT_KEY,
  DESKTOP_WIDTH,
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

/** An attached HTML file of a thread, as `rokura-preview://<threadId>.attachments/<id>`, sandboxed like a preview. */
async function serveAttachment(dir: string, url: URL): Promise<Response> {
  let id: string;

  try {
    id = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return new Response(null, {status: 400});
  }

  if (!id || basename(id) !== id || !/\.html?$/i.test(id))
    return new Response(null, {status: 404});
  const body = await readFile(join(dir, id)).catch(() => null);
  if (!body)
    return new Response('This attachment is no longer there.', {status: 404});

  return new Response(injectScript(body.toString('utf8'), REPORTER), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': CSP,
      'cache-control': 'no-store',
    },
  });
}

/** HTML files the user is about to send, held in memory so they can be viewed before they're stored. */
const pendingPages = new Map<string, string>();
const MAX_PENDING_PAGES = 20;
const PENDING_HOST = `pending.${ATTACHMENT_KEY}`;

/** Holds a not-yet-sent HTML file and returns where it's served, sandboxed like an attachment. */
export function stagePendingPage(html: string): string {
  const key = `${crypto.randomUUID()}.html`;
  pendingPages.set(key, html);
  while (pendingPages.size > MAX_PENDING_PAGES)
    pendingPages.delete(pendingPages.keys().next().value!);

  return `${PREVIEW_SCHEME}://${PENDING_HOST}/${key}`;
}

function servePending(url: URL): Response {
  const html = pendingPages.get(url.pathname.slice(1));
  if (html === undefined)
    return new Response('This file is no longer there.', {status: 404});

  return new Response(injectScript(html, REPORTER), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': CSP,
      'cache-control': 'no-store',
    },
  });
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
    if (url.hostname === PENDING_HOST) return servePending(url);
    const attached = ATTACHMENT_HOST.exec(url.hostname);
    if (attached) return serveAttachment(threadDir(attached[1]!), url);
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
