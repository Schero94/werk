import {SHOW_CANVAS} from './canvas';
import {SHOW_PREVIEW} from './preview';

/**
 * Artifacts are the pages the agent shows the user: a page it built (show_preview) or one it drew on the design kit
 * (show_canvas). Both are saved and served the same way (see preview.ts) and grouped into versions by their `group`;
 * they differ only in how they were made, which `ArtifactKind` records for labels and icons.
 * Users see the kind's own name (Canvas, Preview); "artifacts" is the word for both.
 */
export type ArtifactKind = 'preview' | 'canvas';

/** What users call each kind. */
export const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  preview: 'Preview',
  canvas: 'Canvas',
};

const KINDS: ReadonlyMap<string, ArtifactKind> = new Map([
  [SHOW_PREVIEW, 'preview'],
  [SHOW_CANVAS, 'canvas'],
]);

/** Tools whose successful calls are artifacts. */
export const ARTIFACT_TOOLS: ReadonlySet<string> = new Set(KINDS.keys());

/** The kind of artifact a tool makes, or undefined for any other tool. */
export const artifactKind = (tool: string): ArtifactKind | undefined =>
  KINDS.get(tool);
