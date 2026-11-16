import {cn} from '@/lib/utils';

/** A path's folder and file name, shown muted and bold in a file header. */
const splitPath = (path: string) => {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));

  return {dir: i < 0 ? '' : path.slice(0, i), name: path.slice(i + 1)};
};

/**
 * Lines added and removed, with five squares showing the mix. Compact shows only the squares, and the counts
 * slide in beside them while the pointer is over them.
 */
export function DiffStat({
  additions,
  deletions,
  compact = false,
  squares = true,
}: {
  additions: number;
  deletions: number;
  compact?: boolean;
  squares?: boolean;
}) {
  const total = additions + deletions;
  const green = total ? Math.round((additions / total) * 5) : 0;
  const red = total
    ? Math.min(5 - green, Math.round((deletions / total) * 5))
    : 0;

  // Kept for screen readers while hidden.
  const counts = compact ? 'sr-only group-hover/stat:not-sr-only' : undefined;

  return (
    <span
      className={cn(
        'group/stat inline-flex items-center gap-2 font-mono text-[12px]',
        compact && 'py-1.5',
      )}
    >
      <span className={cn('text-diff-insert-ink', counts)}>+{additions}</span>
      <span className={cn('text-diff-delete-ink', counts)}>−{deletions}</span>
      {squares && (
        <span className="inline-flex gap-px">
          {Array.from({length: 5}, (_, i) => (
            <span
              // Five fixed squares
              key={i}
              className={cn(
                'size-2 rounded-[2px]',
                i < green
                  ? 'bg-diff-insert-ink'
                  : i < green + red
                    ? 'bg-diff-delete-ink'
                    : 'bg-surface-strong',
              )}
            />
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * The file path as a header shows it: the name first, so it's what the eye lands on, and the folder after it in
 * faint, smaller text that gives way first when space runs out.
 */
export function FilePath({path}: {path: string}) {
  const {dir, name} = splitPath(path);

  return (
    <span
      className="flex min-w-0 items-baseline gap-2 select-text"
      title={path}
    >
      <span className="max-w-full shrink-0 truncate text-[13px] font-medium">
        {name}
      </span>
      {dir && (
        <span className="min-w-0 truncate text-[12px] text-muted-soft">
          {dir}
        </span>
      )}
    </span>
  );
}
