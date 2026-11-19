export interface ToolResult {
  ok: boolean;
  /** Full text returned to the model. */
  output: string;
  /** One-line summary for UIs. */
  summary: string;
  /**
   * Images the model should see with `output`, e.g. a screenshot. The session stores them outside the history and
   * sends them as images when the model takes images in tool results; otherwise `output` gets a note saying so.
   */
  images?: ToolImage[];
}

/** An image a tool hands the model. */
export interface ToolImage {
  data: Uint8Array;
  /** One of image/png, image/jpeg, image/gif, image/webp. */
  mediaType: string;
}

export const ok = (output: string, summary: string): ToolResult => ({
  ok: true,
  output,
  summary,
});

export const fail = (message: string): ToolResult => ({
  ok: false,
  output: `Error: ${message}`,
  summary: message,
});
