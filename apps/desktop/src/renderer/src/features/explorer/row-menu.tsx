import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';

/** A tree row's right-click menu: new entries beside it, copy its path, reveal it, rename or delete it. */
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
  onCopyPath: () => void;
  onCopyRelativePath: () => void;
  onReveal: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <DropdownMenuItem onClick={onNewFile}>New File</DropdownMenuItem>
      <DropdownMenuItem onClick={onNewFolder}>New Folder</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={onCopyPath}>Copy Path</DropdownMenuItem>
      <DropdownMenuItem onClick={onCopyRelativePath}>
        Copy Relative Path
      </DropdownMenuItem>
      {canReveal && (
        <DropdownMenuItem onClick={onReveal}>Reveal in Finder</DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
      <DropdownMenuItem onClick={onDuplicate}>Duplicate</DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onClick={onDelete}>
        Delete
      </DropdownMenuItem>
    </>
  );
}
