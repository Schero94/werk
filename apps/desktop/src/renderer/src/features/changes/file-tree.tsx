import type {FileChange} from './file-changes';

interface Folder {
  kind: 'folder';
  /** One or more path segments; a chain of single-child folders is shown as one row, as GitHub does. */
  name: string;
  path: string;
  children: Node[];
}
interface File {
  kind: 'file';
  name: string;
  change: FileChange;
}
type Node = Folder | File;

export function buildTree(changes: FileChange[]): Node[] {
  const root: Folder = {kind: 'folder', name: '', path: '', children: []};

  for (const change of changes) {
    const parts = change.path.split(/[\\/]/).filter(Boolean);
    let folder = root;

    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let next = folder.children.find(
        (n): n is Folder => n.kind === 'folder' && n.name === part,
      );

      if (!next) {
        next = {kind: 'folder', name: part, path, children: []};
        folder.children.push(next);
      }

      folder = next;
    }

    folder.children.push({
      kind: 'file',
      name: parts.at(-1) ?? change.path,
      change,
    });
  }

  return compact(root).children;
}

function compact(folder: Folder): Folder {
  let node = folder;

  // Merge a folder whose only child is a folder into one row: "apps/desktop/src".
  while (
    node.name &&
    node.children.length === 1 &&
    node.children[0]!.kind === 'folder'
  ) {
    const only = node.children[0] as Folder;
    node = {...only, name: `${node.name}/${only.name}`};
  }

  const children = node.children
    .map(n => (n.kind === 'folder' ? compact(n) : n))
    .sort((a, b) =>
      a.kind === b.kind
        ? a.name.localeCompare(b.name)
        : a.kind === 'folder'
          ? -1
          : 1,
    );

  return {...node, children};
}

export function treeOrder(nodes: Node[]): FileChange[] {
  return nodes.flatMap(n =>
    n.kind === 'file' ? [n.change] : treeOrder(n.children),
  );
}
