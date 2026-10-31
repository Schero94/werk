import { SHOW_CANVAS } from "./canvas";
import { SHOW_PREVIEW } from "./preview";

/**
 * Artefacts are the pages the agent shows the user: a page it built (show_preview) or one it drew on the design kit
 * (show_canvas). Both are saved and served the same way (see preview.ts) and grouped into versions by their `group`;
 * they differ only in how they were made, which `ArtefactKind` records for labels and icons.
 *
 * Not to be confused with a project's `Artifact`s, the folders and files a project is made of.
 */
export type ArtefactKind = "preview" | "canvas";

const KINDS: ReadonlyMap<string, ArtefactKind> = new Map([
  [SHOW_PREVIEW, "preview"],
  [SHOW_CANVAS, "canvas"],
]);

/** Tools whose successful calls are artefacts. */
export const ARTEFACT_TOOLS: ReadonlySet<string> = new Set(KINDS.keys());

/** The kind of artefact a tool makes, or undefined for any other tool. */
export const artefactKind = (tool: string): ArtefactKind | undefined => KINDS.get(tool);
