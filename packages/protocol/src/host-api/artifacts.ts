import {SHOW_CANVAS} from './canvas.ts';
import {SHOW_PREVIEW} from './preview.ts';

/**
 * Artifacts are the pages the agent shows the user: a page it built (show_preview) or one it drew on the design kit
 * (show_canvas). Both are saved and served the same way (see preview.ts) and grouped into versions by their `group`;
 * they differ only in how they were made, which `ArtifactKind` records for labels and icons.
 * Users see the kind's own name (Canvas, Preview); "artifacts" is the word for both.
 */
export type ArtifactKind =
  | 'preview'
  | 'canvas'
  | 'file'
  | 'browser'
  | 'explorer'
  | 'command';

/**
 * What users call each kind. A file is one of the project's own files the user opened from the transcript; a browser
 * is a tab of the app's built-in browser, opened by the user or the agent; the explorer browses the project's files;
 * a command is a run_command call's output, full size.
 */
export const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  preview: 'Preview',
  canvas: 'Canvas',
  file: 'File',
  browser: 'Browser',
  explorer: 'Files',
  command: 'Command',
};

/**
 * A project file read to show in a tab: text (Markdown, code, anything readable), an HTML page served sandboxed like a
 * preview, an image as a data URL, or a file too big or binary to show.
 */
/** `folder` is the name of the project folder the file is in, `relative` its path there; never a host path. */
export type FileArtifact = {relative: string; folder: string} & (
  | {type: 'text'; text: string}
  | {type: 'html'; url: string}
  | {type: 'image'; url: string}
  | {type: 'unsupported'; reason: string}
);

/** One entry of a project folder, as the file explorer lists it. */
export interface DirEntry {
  name: string;
  dir: boolean;
}

/** A line that matched a code search: path as "folder-name/rest", 1-based line, the line's text (trimmed). */
export interface CodeMatch {
  path: string;
  line: number;
  text: string;
}

/** A preview or canvas another thread of the project showed: its newest version, for listing and opening it there. */
export interface ThreadArtifact {
  threadId: string;
  threadTitle: string;
  group: string;
  title: string;
  kind: ArtifactKind;
  versions: number;
  /** When the thread was last updated, newest first in lists. */
  updatedAt: number;
}

const KINDS: ReadonlyMap<string, ArtifactKind> = new Map([
  [SHOW_PREVIEW, 'preview'],
  [SHOW_CANVAS, 'canvas'],
]);

/** Tools whose successful calls are artifacts. */
export const ARTIFACT_TOOLS: ReadonlySet<string> = new Set(KINDS.keys());

/** The kind of artifact a tool makes, or undefined for any other tool. */
export const artifactKind = (tool: string): ArtifactKind | undefined =>
  KINDS.get(tool);
