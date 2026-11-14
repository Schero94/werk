import {existsSync, statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {basename, extname, join, normalize, posix, resolve} from 'node:path';

import {type ExtraTools, fail, ok, toolFromDef} from '@n8n-loop/core';
import {
  ATTACHMENT_KEY,
  DESKTOP_WIDTH,
  KIT_HOST,
  MAX_PREVIEW_PAGES,
  PREVIEW_SCHEME,
  previewKey,
  SHOW_PREVIEW,
  THUMB_PATH,
} from '@n8n-loop/protocol/host-api/preview';
import {CloudSandbox, type Mount, type Sandbox} from '@n8n-loop/sandbox';
import {z} from 'zod';

import {kitAsset} from './canvas-assets';
import {
  CONTENT_TYPES,
  ensurePreviewsIgnored,
  injectScript,
  isInside,
  PREVIEWS_DIR,
  realish,
  snapshotFolder,
  snapshotRemoteFolder,
  threadPreviewRoot,
} from './preview-files';

/** Captures a page as a PNG, cached at `cache`; null when it can't. Only the desktop app can. */
export type PageThumbnailer = (opts: {
  url: string;
  cache: string;
  width: number;
}) => Promise<Buffer | null>;

const schema = z.object({
  title: z.string().min(1).max(100).describe('Shown above the preview.'),
  group: z
    .string()
    .max(100)
    .optional()
    .describe(
      "Names one exploration, e.g. 'app-structure'. Pass the same group when you show a new iteration of it; the chat keeps the newest and the user can flip back to earlier ones. Default: the title.",
    ),
  dir: z
    .string()
    .describe(
      "Workspace path of the folder you built the preview into, inside this thread's preview folder.",
    ),
  pages: z
    .array(
      z.object({
        file: z
          .string()
          .describe('An HTML file in dir, e.g. index.html or option-b.html.'),
        label: z
          .string()
          .min(1)
          .max(60)
          .describe('What the user chooses it by, e.g. "Now" or "B: labels".'),
        width: z
          .number()
          .int()
          .min(160)
          .max(1600)
          .optional()
          .describe(
            "A fixed width in pixels, e.g. a sidebar's; default: laid out as a 1280x800 window.",
          ),
      }),
    )
    .min(1)
    .max(MAX_PREVIEW_PAGES)
    .optional()
    .describe(
      "Several versions side by side, current first; the user can choose one. Default: dir's index.html.",
    ),
});

const DESCRIPTION = `Show a web page you built in the chat, for the user to open full size and try. Use it for anything that shows how an app, screen or component looks or behaves (a UI you changed, a mockup, design options), even a quick one: a single plain index.html with no build is fine. Build it into a folder in this thread's preview folder first; this tool only shows it, in a sandbox without network access. Pass several pages to compare versions, and the same group to show a new iteration of an earlier preview.`;

/** Fixed, so it can sit in the system prompt; the thread's own folder is in the context. */
const SECTION = `${SHOW_PREVIEW} shows a page you built in the chat, live, for the user to try. Use it when seeing or clicking through something helps more than describing it: a UI you built or changed, design options to compare, a richer explanation that needs the project's own components, or a designed page the user asked for. For quick diagrams of code, architecture or data inside the conversation, use show_canvas instead: it needs no build.
- When the user asks for an HTML page or visual, something to share or open outside the chat, or names a design guideline or brand, write a free-form page of your own here, not a canvas: a layout made for the story (steps to click through, before and after, what the model sees next to what the code does) rather than generic boxes and arrows. Plain HTML with its own CSS is fine.
- Think about what will help the user decide. When they're exploring how a UI could work, trying a few real options usually says more than reading about them, so a quick prototype of each is often the better answer than a write-up, and it's cheaper than building the wrong one for real. Prefer it to ASCII art or long tables. Don't use it for changes with no visible effect.
- Build each preview into its own folder in this thread's preview folder, which the context gives, with an index.html. That folder is this thread's and is kept out of git.
- Build with the project's own tools through run_command: its bundler and config, its CSS pipeline (Tailwind, Sass…), Storybook, or plain HTML for a quick mockup. Don't start the app or its dev server; build static files. Root-relative asset paths work.
- Style pages with the design source the user gave first: when they link a guideline or brand site, fetch it and use its real tokens (colours, type, spacing, motifs) from its pages or CSS, and say where they came from. Without one, use the project's own design system (its CSS, tokens and fonts) so they look like the app.
- Render the project's real components rather than redrawing them. Replace what they need from outside the UI (env vars, API calls, IPC, app globals, server data) with fake but realistic data in the preview's own code. The page can't reach the network.
- To compare options, build one page per version, the current one first, and pass them as pages. The user can choose one, and their pick comes as a message.
- When you revise a preview after feedback, show it again with the same group (it defaults to the title). It becomes the next iteration: the chat shows the newest, and the user can flip back to earlier ones.
- First look for a preview skill in .agents/skills. If there's none, once a preview builds and looks right, save how you built it as one (.agents/skills/preview/SKILL.md with a name and description in its frontmatter, plus the scripts and setup code it uses) so later previews are quick. Tell the user you added it.`;

/** Workspace path of a folder inside the first project folder, as the agent addresses it. */
function workspacePath(mounts: readonly Mount[], rel: string): string {
  return mounts.length > 1 ? `${mounts[0]!.name}/${rel}` : rel;
}

/**
 * The preview tool for one thread. The agent builds pages into the thread's folder in the project; showing one copies
 * it to `threadDir`, so it shows again when the thread is reopened, whatever happens to the project's copy.
 */
export function previewTools({
  threadId,
  threadDir,
  sandbox,
}: {
  threadId: string;
  threadDir: string;
  sandbox: Sandbox;
}): ExtraTools {
  const mounts = sandbox.mounts;
  const projectDir = mounts[0]?.path;
  if (!projectDir) return {tools: {}};
  // A cloud thread's files are on another machine: its paths aren't this computer's, and only its shell reaches them.
  const remote = sandbox instanceof CloudSandbox;

  if (remote) {
    const dir = posix.join(projectDir, PREVIEWS_DIR);
    void sandbox
      .run(
        'sh',
        [
          '-c',
          `mkdir -p "$1" && { [ -f "$1/.gitignore" ] || printf '%s\\n' "# Previews n8n Loop's agent builds: scratch files, never committed." '*' > "$1/.gitignore"; }`,
          'sh',
          dir,
        ],
        {cwd: projectDir},
      )
      .catch(() => {});
  } else {
    try {
      ensurePreviewsIgnored(projectDir);
    } catch {
      // A folder the app can't write to can't hold previews either; the tool says so when it's used.
    }
  }

  const root = remote
    ? posix.join(projectDir, PREVIEWS_DIR, threadId)
    : realish(threadPreviewRoot(projectDir, threadId));

  const inside = remote
    ? (p: string, c: string) =>
        c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`)
    : isInside;

  const folder = `${workspacePath(mounts, join(PREVIEWS_DIR, threadId))}/`;

  const tool = toolFromDef({
    description: DESCRIPTION,
    schema,
    async run(input, ctx) {
      if (!ctx.callId)
        return fail('This call has no id to keep the preview under.');
      let dir: string;

      try {
        dir = ctx.sandbox.resolve(input.dir);
      } catch (err) {
        return fail((err as Error).message);
      }

      if (!inside(root, dir))
        return fail(
          `Build previews in this thread's preview folder, ${folder}, and show them from there.`,
        );
      const isDir = remote
        ? (await sandbox.stat(dir).catch(() => undefined)) !== undefined &&
          (await sandbox.readDir(dir).then(
            () => true,
            () => false,
          ))
        : existsSync(dir) && statSync(dir).isDirectory();

      if (!isDir) return fail(`Folder not found: ${input.dir}`);
      const pages = input.pages ?? [{file: 'index.html', label: input.title}];

      for (const page of pages) {
        const file = remote
          ? posix.resolve(dir, page.file)
          : resolve(dir, page.file);

        const exists = remote
          ? (await sandbox.stat(file).catch(() => undefined)) !== undefined
          : existsSync(file);

        if (!inside(dir, file) || !/\.html?$/i.test(file) || !exists) {
          return fail(`${page.file} isn't an HTML file in ${input.dir}.`);
        }
      }

      try {
        const dest = join(threadDir, 'previews', previewKey(ctx.callId));
        if (remote) await snapshotRemoteFolder(sandbox, dir, dest);
        else await snapshotFolder(dir, dest);
      } catch (err) {
        return fail((err as Error).message);
      }

      const shown =
        pages.length > 1
          ? `Showing ${pages.length} versions side by side: ${pages.map(p => p.label).join(', ')}. The user can choose one; their pick arrives as a message.`
          : 'Showing the preview in the chat.';

      return ok(
        `${shown} Runtime errors aren't reported back, so ask the user if it looks right.`,
        input.title,
      );
    },
  });

  return {
    tools: {[SHOW_PREVIEW]: tool},
    sections: [
      {
        slot: 'app',
        title: 'Previewing UI',
        body: SECTION,
        context: `This thread's preview folder: \`${folder}\``,
      },
    ],
  };
}

const HOST =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{16})$/;

// Pages post their height, errors and unhandled Escape presses to the app; the frame has no other way out.
const REPORTER = `(() => {
  const post = (msg) => parent.postMessage({ source: "rokura-preview", ...msg }, "*");
  window.__rokuraReport = (e) => post({ type: "error", message: String(e?.message ?? e) });
  addEventListener("error", (e) => window.__rokuraReport(e.error ?? e.message));
  addEventListener("unhandledrejection", (e) => window.__rokuraReport(e.reason));
  // Keys go to the frame once it has focus; pass Escape on unless the page used it (closing its own menu, say).
  // Caught first, so a page that stops the event still passes it on; whether it handled it is known once it's dispatched.
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") setTimeout(() => e.defaultPrevented || post({ type: "escape" }));
  }, true);
  addEventListener("DOMContentLoaded", () => {
    new ResizeObserver(() => post({ type: "height", height: document.documentElement.scrollHeight })).observe(document.documentElement);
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
async function serveKit(url: URL): Promise<Response> {
  const asset = await kitAsset(url.pathname.slice(1));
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
 * the desktop app serves it through Electron's protocol and a headless host could serve it over HTTP.
 */
export function previewHandler(
  threadDir: (threadId: string) => string,
  thumbnail?: PageThumbnailer,
): (req: Request) => Promise<Response> {
  return async req => {
    const url = new URL(req.url);
    if (url.hostname === KIT_HOST) return serveKit(url);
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
