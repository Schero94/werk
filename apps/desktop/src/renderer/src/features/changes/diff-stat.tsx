import { cn } from "@/lib/utils";

/** A path's folder and file name, shown muted and bold in a file header. */
export const splitPath = (path: string) => {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { dir: i < 0 ? "" : path.slice(0, i), name: path.slice(i + 1) };
};

/** Lines added and removed, with five squares showing the mix. */
export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const green = total ? Math.round((additions / total) * 5) : 0;
  const red = total ? Math.min(5 - green, Math.round((deletions / total) * 5)) : 0;
  return (
    <span className="inline-flex items-center gap-2 font-mono text-[12px]">
      <span className="text-diff-insert-ink">+{additions}</span>
      <span className="text-diff-delete-ink">−{deletions}</span>
      <span className="inline-flex gap-px">
        {Array.from({ length: 5 }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: five fixed squares
            key={i}
            className={cn(
              "size-2 rounded-[2px]",
              i < green ? "bg-diff-insert-ink" : i < green + red ? "bg-diff-delete-ink" : "bg-surface-strong",
            )}
          />
        ))}
      </span>
    </span>
  );
}

/** The file path as a header shows it: the folder muted, the name bold. */
export function FilePath({ path }: { path: string }) {
  const { dir, name } = splitPath(path);
  return (
    <span className="min-w-0 truncate font-mono text-[12px] select-text" title={path}>
      {dir && <span className="text-muted-ink">{dir}/</span>}
      <span className="font-semibold">{name}</span>
    </span>
  );
}
