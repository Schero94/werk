/** Replaced by `show_page`; kept so threads that used it still show their previews. */
export const SHOW_PREVIEW = 'show_preview';

/**
 * Serves saved previews to the sandboxed frames that show them. Each preview is its own host,
 * `rokura-preview://<threadId>.<key>/`, so a build's root-relative paths ("/assets/app.js") resolve inside it.
 */
export const PREVIEW_SCHEME = 'rokura-preview';

/** Most versions one preview shows side by side. */
export const MAX_PREVIEW_PAGES = 6;

/** Path prefix under a preview's host that serves a page's thumbnail instead of the page. */
export const THUMB_PATH = '/__thumb__/';

/** The size pages without a fixed width are laid out, captured and shown at. */
export const DESKTOP_WIDTH = 1280;
export const DESKTOP_HEIGHT = 800;

/** The width a page written as HTML is checked at: the chat's column, where it sits as part of the reply. */
export const INLINE_WIDTH = 772;

/**
 * A page's address for a frame, telling the page what's around it: the app's light or dark mode, and whether it sits
 * in the chat (`inline`) rather than in its own tab. The design kit reads it; other pages ignore it.
 */
export const pageFrameUrl = (
  url: string,
  opts: {mode: 'light' | 'dark'; inline?: boolean},
): string => `${url}#mode=${opts.mode}${opts.inline ? '&inline' : ''}`;

/** A page of a preview: an HTML file in its folder, and the label it's chosen by. */
export interface PreviewPage {
  file: string;
  label: string;
  /** A fixed width in pixels, e.g. a sidebar's; absent shares the card's width. */
  width?: number;
}

function fnv1a(s: string, seed: number): string {
  let h = seed >>> 0;

  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }

  return h.toString(16).padStart(8, '0');
}

/**
 * Where a tool call's preview is saved, and part of its host. Call ids come from the model provider and may mix case,
 * which hosts don't keep, so they're hashed to 16 lowercase hex digits.
 */
export const previewKey = (callId: string): string =>
  fnv1a(callId, 0x811c9dc5) + fnv1a(callId, 0x050c5d1f);

const encodePath = (file: string): string =>
  file
    .replace(/^\.?\//, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');

export const previewUrl = (
  threadId: string,
  callId: string,
  file: string,
): string =>
  `${PREVIEW_SCHEME}://${threadId.toLowerCase()}.${previewKey(callId)}/${encodePath(file)}`;

/** The host that serves the canvas kit's shared files (Mermaid, the font), bundled with the app, to every page. */
export const KIT_HOST = 'kit';

export const kitUrl = (file: string): string =>
  `${PREVIEW_SCHEME}://${KIT_HOST}/${file}`;

/** The host part that serves a thread's attached files instead of a preview. */
export const ATTACHMENT_KEY = 'attachments';

/** An attached HTML file, served sandboxed with no network, like a preview. */
export const attachmentUrl = (threadId: string, id: string): string =>
  `${PREVIEW_SCHEME}://${threadId.toLowerCase()}.${ATTACHMENT_KEY}/${encodeURIComponent(id)}`;

/** A PNG of the page as it first renders, made the first time it's asked for. */
export const previewThumbUrl = (
  threadId: string,
  callId: string,
  page: PreviewPage,
): string =>
  `${PREVIEW_SCHEME}://${threadId.toLowerCase()}.${previewKey(callId)}${THUMB_PATH}${encodePath(page.file)}?w=${page.width ?? DESKTOP_WIDTH}`;

/**
 * A show_page (or older show_preview or show_canvas) call's pages, read from its input as the transcript stored it. `group` ties iterations of one
 * exploration together: the call's own group, or else its title.
 */
export function previewPages(input: unknown): {
  title: string;
  group: string;
  pages: PreviewPage[];
  /** Written as HTML on the design kit, so it's shown in the chat itself; a built folder gets a card. */
  inline: boolean;
} {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<
    string,
    unknown
  >;

  const title = typeof raw.title === 'string' && raw.title ? raw.title : 'Page';

  const group =
    typeof raw.group === 'string' && raw.group.trim()
      ? raw.group.trim()
      : title;

  const pages = Array.isArray(raw.pages)
    ? raw.pages.flatMap((p): PreviewPage[] => {
        if (!p || typeof p !== 'object') return [];
        const {file, label, width} = p as Record<string, unknown>;
        if (typeof file !== 'string' || typeof label !== 'string') return [];

        return [{file, label, ...(typeof width === 'number' ? {width} : {})}];
      })
    : [];

  return {
    title,
    group,
    pages: pages.length ? pages : [{file: 'index.html', label: title}],
    inline: typeof raw.html === 'string',
  };
}

/** What a preview's page posts to the window that shows it. */
export type PreviewMessage =
  | {source: 'rokura-preview'; type: 'height'; height: number}
  | {source: 'rokura-preview'; type: 'error'; message: string}
  /** Escape pressed in the page, which didn't handle it. */
  | {source: 'rokura-preview'; type: 'escape'}
  /** The page asks the app to show a project file, as "path" or "path:line". */
  | {source: 'rokura-preview'; type: 'open-file'; path: string}
  /** The page starts a question: text for the composer, which the user finishes and sends. */
  | {source: 'rokura-preview'; type: 'ask'; text: string};
