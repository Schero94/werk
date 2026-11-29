import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';

/** A tree row's right-click menu: new entries beside it, copy its path, reveal it, and (for an item) rename or delete it. */
export function RowMenuContent({
  canReveal,
  onNewFile,
  onNewFolder,
  onCopyPath,
  onCopyRelativePath,
  onReveal,
  onRename,
  onDuplicate,
  onDelete,
}: {
  canReveal: boolean;
  onNewFile: () => void;
  onNewFolder: () => void;
  onCopyPath?: () => void;
  onCopyRelativePath?: () => void;
  onReveal?: () => void;
  onRename?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}) {
  const hasPathActions =
    Boolean(onCopyPath) ||
    Boolean(onCopyRelativePath) ||
    (canReveal && Boolean(onReveal));

  const hasEditActions =
    Boolean(onRename) || Boolean(onDuplicate) || Boolean(onDelete);

  return (
    <>
      <DropdownMenuItem onClick={onNewFile}>New File</DropdownMenuItem>
      <DropdownMenuItem onClick={onNewFolder}>New Folder</DropdownMenuItem>
      {hasPathActions && (
        <>
          <DropdownMenuSeparator />
          {onCopyPath && (
            <DropdownMenuItem onClick={onCopyPath}>Copy Path</DropdownMenuItem>
          )}
          {onCopyRelativePath && (
            <DropdownMenuItem onClick={onCopyRelativePath}>
              Copy Relative Path
            </DropdownMenuItem>
          )}
          {canReveal && onReveal && (
            <DropdownMenuItem onClick={onReveal}>
              Reveal in Finder
            </DropdownMenuItem>
          )}
        </>
      )}
      {hasEditActions && (
        <>
          <DropdownMenuSeparator />
          {onRename && (
            <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
          )}
          {onDuplicate && (
            <DropdownMenuItem onClick={onDuplicate}>Duplicate</DropdownMenuItem>
          )}
          {onDelete && (
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              Delete
            </DropdownMenuItem>
          )}
        </>
      )}
    </>
  );
}
