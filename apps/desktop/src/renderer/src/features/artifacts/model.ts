import {
  ARTIFACT_TOOLS,
  type ArtifactKind,
  artifactKind,
} from '@n8n-loop/protocol/host-api/artifacts';
import {
  CodeGuideInput,
  SHOW_CODE_GUIDE,
} from '@n8n-loop/protocol/host-api/code-guide';
import {
  type PreviewPage,
  previewPages,
} from '@n8n-loop/protocol/host-api/preview';

import type {Item} from '../transcript/transcript-reducer';

/** One successful presentation call: a version of its artifact. */
interface VersionBase {
  callId: string;
  /** 1-based, in the order they were shown. */
  n: number;
  title: string;
}

export type ArtifactVersion = VersionBase &
  (
    | {kind: 'code-guide'; guide: CodeGuideInput; pages: []}
    | {kind: Exclude<ArtifactKind, 'code-guide'>; pages: PreviewPage[]}
  );

/** Every version the thread showed under one group, oldest first. */
export interface Artifact {
  group: string;
  versions: ArtifactVersion[];
}

/** A thread's artifacts by group, and the group of each call. */
export interface Artifacts {
  byGroup: Map<string, Artifact>;
  groupOf: Map<string, string>;
}

export const latest = (a: Artifact): ArtifactVersion => a.versions.at(-1)!;

/** Gathers a thread's artifacts from its transcript: each successful call is the next version of its group. */
export function collectArtifacts(items: Item[]): Artifacts {
  const byGroup = new Map<string, Artifact>();
  const groupOf = new Map<string, string>();

  for (const item of items) {
    if (
      item.kind !== 'tool' ||
      item.status !== 'ok' ||
      !ARTIFACT_TOOLS.has(item.tool)
    )
      continue;
    const parsedGuide =
      item.tool === SHOW_CODE_GUIDE
        ? CodeGuideInput.safeParse(item.input)
        : undefined;

    if (parsedGuide && !parsedGuide.success) continue;
    const guide = parsedGuide?.data;
    const {title, group, pages} = guide
      ? {title: guide.title, group: guide.group ?? guide.title, pages: []}
      : previewPages(item.input);

    const artifact = byGroup.get(group) ?? {group, versions: []};
    const base = {callId: item.id, n: artifact.versions.length + 1, title};
    const kind = artifactKind(item.tool)!;
    if (guide)
      artifact.versions.push({...base, kind: 'code-guide', guide, pages: []});
    else if (kind !== 'code-guide')
      artifact.versions.push({...base, kind, pages});

    byGroup.set(group, artifact);
    groupOf.set(item.id, group);
  }

  return {byGroup, groupOf};
}

/** Where an artifact is opened at: a version, or null to follow the newest as new ones arrive, and a page of it. */
export interface ArtifactAt {
  group: string;
  n: number | null;
  page: number;
}

/**
 * An artifact open in its own tab beside the conversation. Unlike tool tabs, which belong to a checkout and live in
 * the main process, these belong to one thread and live in the renderer: they're views of its transcript.
 */
export interface ArtifactTab extends ArtifactAt {
  kind: 'artifact';
  id: string;
}

const PREFIX = 'artifact:';
export const artifactTabId = (group: string): string => PREFIX + group;
export const isArtifactTabId = (id: string): boolean => id.startsWith(PREFIX);

/** The version a tab shows: its pinned one, or the newest. */
export function versionAt(a: Artifact, n: number | null): ArtifactVersion {
  return (n !== null && a.versions.find(v => v.n === n)) || latest(a);
}
