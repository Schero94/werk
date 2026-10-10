import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileDiffIcon,
  FileIcon,
  FileMinusIcon,
  FilePlusIcon,
  FolderIcon,
  FolderOpenIcon,
  MessageSquareIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { FileChange } from "./file-changes";
import type { ReviewComment } from "./review";
import type { FileStatus } from "./use-file-diffs";

interface Folder {
  kind: "folder";
  /** One or more path segments; a chain of single-child folders is shown as one row, as GitHub does. */
  name: string;
  path: string;
  children: Node[];
}
interface File {
  kind: "file";
  name: string;
  change: FileChange;
}
type Node = Folder | File;

export function buildTree(changes: FileChange[]): Node[] {
  const root: Folder = { kind: "folder", name: "", path: "", children: [] };
  for (const change of changes) {
    const parts = change.path.split(/[\\/]/).filter(Boolean);
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let next = folder.children.find((n): n is Folder => n.kind === "folder" && n.name === part);
      if (!next) {
        next = { kind: "folder", name: part, path, children: [] };
        folder.children.push(next);
      }
      folder = next;
    }
    folder.children.push({ kind: "file", name: parts.at(-1) ?? change.path, change });
  }
  return compact(root).children;
}

function compact(folder: Folder): Folder {
  let node = folder;
  // Merge a folder whose only child is a folder into one row: "apps/desktop/src".
  while (node.name && node.children.length === 1 && node.children[0]!.kind === "folder") {
    const only = node.children[0] as Folder;
    node = { ...only, name: `${node.name}/${only.name}` };
  }
  const children = node.children
    .map((n) => (n.kind === "folder" ? compact(n) : n))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1));
  return { ...node, children };
}

export function treeOrder(nodes: Node[]): FileChange[] {
  return nodes.flatMap((n) => (n.kind === "file" ? [n.change] : treeOrder(n.children)));
}

export function FileTree({
  nodes,
  statuses,
  comments,
  viewed,
  onSelect,
}: {
  nodes: Node[];
  comments: ReviewComment[];
  viewed: Set<string>;
  statuses: Map<string, FileStatus>;
  onSelect: (path: string) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const toggle = (path: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const render = (list: Node[], depth: number) =>
    list.map((node) => {
      const indent = { paddingLeft: 8 + depth * 16 };
      if (node.kind === "folder") {
        const open = !closed.has(node.path);
        const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
        const Icon = open ? FolderOpenIcon : FolderIcon;
        return (
          <li key={`d:${node.path}`}>
            <button
              type="button"
              title={node.path}
              style={indent}
              className="flex w-full cursor-pointer items-center gap-1 rounded-md py-1 pr-2 text-left text-body-strong hover:bg-surface-card"
              onClick={() => toggle(node.path)}
            >
              <Chevron size={14} className="shrink-0 text-muted-ink" />
              <Icon size={15} className="shrink-0 text-muted-soft" fill="currentColor" fillOpacity={0.25} />
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
            </button>
            {open && <ul>{render(node.children, depth + 1)}</ul>}
          </li>
        );
      }
      const { path } = node.change;
      const count = comments.filter((c) => c.path === path).length;
      return (
        <li key={`f:${path}`}>
          <button
            type="button"
            title={path}
            // Files line up with folder names, past the folder chevron.
            style={{ paddingLeft: 8 + depth * 16 + 18 }}
            className={cn(
              "flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-left text-body-strong hover:bg-surface-card",
              viewed.has(path) && "text-muted-ink",
            )}
            onClick={() => onSelect(path)}
          >
            <StatusIcon status={statuses.get(path)} />
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                statuses.get(path) === "deleted" && "text-muted-ink line-through decoration-muted-soft",
              )}
            >
              {node.name}
            </span>
            {count > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[12px] text-muted-ink">
                <MessageSquareIcon size={12} />
                {count}
              </span>
            )}
          </button>
        </li>
      );
    });

  return <ul>{render(nodes, 0)}</ul>;
}

const STATUS = {
  new: { Icon: FilePlusIcon, label: "Added", className: "text-success-ink" },
  modified: { Icon: FileDiffIcon, label: "Modified", className: "text-warning-ink" },
  deleted: { Icon: FileMinusIcon, label: "Deleted", className: "text-error-ink" },
} as const;

function StatusIcon({ status }: { status: FileStatus | undefined }) {
  if (!status) return <FileIcon size={14} className="shrink-0 text-muted-ink" />;
  const { Icon, label, className } = STATUS[status];
  return (
    <span title={label} className="inline-flex shrink-0">
      <Icon size={14} aria-label={label} className={cn(className, "opacity-65")} />
    </span>
  );
}
