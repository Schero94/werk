/** The tool that shows a page the agent built, live in the transcript. */
export const SHOW_PREVIEW = "show_preview";

/**
 * Serves saved previews to the sandboxed frames that show them. Each preview is its own host,
 * `rokura-preview://<threadId>.<key>/`, so a build's root-relative paths ("/assets/app.js") resolve inside it.
 */
export const PREVIEW_SCHEME = "rokura-preview";

/** Most versions one preview shows side by side. */
export const MAX_PREVIEW_PAGES = 6;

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
  return h.toString(16).padStart(8, "0");
}

/**
 * Where a tool call's preview is saved, and part of its host. Call ids come from the model provider and may mix case,
 * which hosts don't keep, so they're hashed to 16 lowercase hex digits.
 */
export const previewKey = (callId: string): string => fnv1a(callId, 0x811c9dc5) + fnv1a(callId, 0x050c5d1f);

export const previewUrl = (threadId: string, callId: string, file: string): string => {
  const path = file
    .replace(/^\.?\//, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  return `${PREVIEW_SCHEME}://${threadId.toLowerCase()}.${previewKey(callId)}/${path}`;
};

/** A show_preview call's pages, read from its input as the transcript stored it. */
export function previewPages(input: unknown): { title: string; pages: PreviewPage[] } {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const title = typeof raw.title === "string" && raw.title ? raw.title : "Preview";
  const pages = Array.isArray(raw.pages)
    ? raw.pages.flatMap((p): PreviewPage[] => {
        if (!p || typeof p !== "object") return [];
        const { file, label, width } = p as Record<string, unknown>;
        if (typeof file !== "string" || typeof label !== "string") return [];
        return [{ file, label, ...(typeof width === "number" ? { width } : {}) }];
      })
    : [];
  return { title, pages: pages.length ? pages : [{ file: "index.html", label: title }] };
}

/** What a preview's page posts to the window that shows it. */
export type PreviewMessage =
  | { source: "rokura-preview"; type: "height"; height: number }
  | { source: "rokura-preview"; type: "error"; message: string };
