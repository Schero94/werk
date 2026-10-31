import type { ArtifactInput } from "@shared/inputs";
import type { Artifact, ArtifactKind } from "@shared/types";
import { FolderIcon } from "@/components/icons";

/** What the "Add" menu offers, one entry per kind. `pick` returns nothing when the user cancels. */
export const ADDABLE_KINDS: { kind: ArtifactKind; label: string; pick: () => Promise<ArtifactInput[]> }[] = [
  {
    kind: "folder",
    label: "Folder…",
    pick: async () => (await window.rokura.pickFolders()).map((path) => ({ kind: "folder", path })),
  },
];

export function ArtifactIcon({ kind, size = 14 }: { kind: ArtifactKind; size?: number }) {
  switch (kind) {
    case "folder":
      return <FolderIcon size={size} />;
  }
}

/** A secondary line identifying the artifact, e.g. a folder's path. */
export function artifactDetail(a: Pick<Artifact, "kind" | "path">): string {
  switch (a.kind) {
    case "folder":
      return a.path;
  }
}

/** The name an artifact will likely get before the project is saved. */
export function draftName(a: ArtifactInput): string {
  switch (a.kind) {
    case "folder":
      return a.path.split(/[\\/]/).filter(Boolean).at(-1) ?? a.path;
  }
}
