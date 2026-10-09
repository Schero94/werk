export interface EditStrings {
  oldString: string;
  newString: string;
}

/** The edits of a multi_edit call, skipping any that are malformed; empty when the input isn't one. */
export function multiEditStrings(input: unknown): EditStrings[] {
  if (!input || typeof input !== "object") return [];
  const { edits } = input as Record<string, unknown>;
  if (!Array.isArray(edits)) return [];
  const out: EditStrings[] = [];
  for (const edit of edits) {
    if (!edit || typeof edit !== "object") continue;
    const { old_string, new_string } = edit as Record<string, unknown>;
    if (typeof old_string === "string" && typeof new_string === "string") {
      out.push({ oldString: old_string, newString: new_string });
    }
  }
  return out;
}
