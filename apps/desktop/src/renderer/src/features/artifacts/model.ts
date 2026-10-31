import { ARTEFACT_TOOLS, type ArtefactKind, artefactKind } from "@shared/artefacts";
import { type PreviewPage, previewPages } from "@shared/preview";
import type { Item } from "@/features/transcript/transcript-reducer";

/** One call of show_preview or show_canvas: a version of its artefact. */
export interface ArtefactVersion {
  callId: string;
  /** 1-based, in the order they were shown. */
  n: number;
  title: string;
  kind: ArtefactKind;
  pages: PreviewPage[];
}

/** Every version the thread showed under one group, oldest first. */
export interface Artefact {
  group: string;
  versions: ArtefactVersion[];
}

/** A thread's artefacts by group, and the group of each call. */
export interface Artefacts {
  byGroup: Map<string, Artefact>;
  groupOf: Map<string, string>;
}

export const latest = (a: Artefact): ArtefactVersion => a.versions.at(-1)!;

/** Gathers a thread's artefacts from its transcript: each successful call is the next version of its group. */
export function collectArtefacts(items: Item[]): Artefacts {
  const byGroup = new Map<string, Artefact>();
  const groupOf = new Map<string, string>();
  for (const item of items) {
    if (item.kind !== "tool" || item.status !== "ok" || !ARTEFACT_TOOLS.has(item.tool)) continue;
    const { title, group, pages } = previewPages(item.input);
    const artefact = byGroup.get(group) ?? { group, versions: [] };
    artefact.versions.push({
      callId: item.id,
      n: artefact.versions.length + 1,
      title,
      kind: artefactKind(item.tool)!,
      pages,
    });
    byGroup.set(group, artefact);
    groupOf.set(item.id, group);
  }
  return { byGroup, groupOf };
}

/** Where an artefact is opened at: a version, or null to follow the newest as new ones arrive, and a page of it. */
export interface ArtefactAt {
  group: string;
  n: number | null;
  page: number;
}

/**
 * An artefact open in its own tab beside the conversation. Unlike tool tabs, which belong to a checkout and live in
 * the main process, these belong to one thread and live in the renderer: they're views of its transcript.
 */
export interface ArtefactTab extends ArtefactAt {
  kind: "artefact";
  id: string;
}

const PREFIX = "artefact:";
export const artefactTabId = (group: string): string => PREFIX + group;
export const isArtefactTabId = (id: string): boolean => id.startsWith(PREFIX);

/** The version a tab shows: its pinned one, or the newest. */
export function versionAt(a: Artefact, n: number | null): ArtefactVersion {
  return (n !== null && a.versions.find((v) => v.n === n)) || latest(a);
}
