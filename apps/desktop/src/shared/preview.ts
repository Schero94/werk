/** The tool that bundles a React component and shows it live in the transcript. */
export const RENDER_COMPONENT = "render_component";

/** Serves built previews to the sandboxed iframes that show them: `rokura-preview://preview/<threadId>/<previewId>`. */
export const PREVIEW_SCHEME = "rokura-preview";

/** A tool call's id as a folder and URL segment; ids come from the model provider, so they're cleaned up. */
export const previewId = (callId: string): string => callId.replace(/[^A-Za-z0-9_-]/g, "_");

export const previewUrl = (threadId: string, callId: string): string =>
  `${PREVIEW_SCHEME}://preview/${encodeURIComponent(threadId)}/${previewId(callId)}`;

/** What a preview's page posts to the window that shows it. */
export type PreviewMessage =
  | { source: "rokura-preview"; type: "height"; height: number }
  | { source: "rokura-preview"; type: "error"; message: string };
