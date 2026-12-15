import type {OutsideWorktree} from '@n8n-loop/protocol/host-api/types';
import {FolderGit2Icon} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useRef, useState} from 'react';

import {CheckIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {
  CommandItem,
  CommandMeta,
  CommandNote,
  CommandSearch,
  KeyHint,
} from '@/components/ui/command';
import {Dialog, DialogContent} from '@/components/ui/dialog';
import {menuFooterClass} from '@/components/ui/menu-styles';
import {
  paletteContentClass,
  paletteFooterClass,
  paletteItemClass,
  paletteOverlayClass,
} from '@/features/command-palette/command-palette';
import {cn} from '@/lib/utils';

/** A path with the home folder shown as `~`. */
const tildify = (path: string) =>
  path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

/**
 * Picks worktrees on disk to add to the sidebar, in the command palette's look: space (or a click) ticks one, ⌘A ticks
 * every one shown, Enter adds the ticked ones, or the highlighted one when none is ticked. Delete removes the ticked
 * ones from disk instead, after a confirm.
 */
export function ImportWorktreesDialog({
  found,
  onClose,
  onImport,
  onDelete,
}: {
  found: OutsideWorktree[];
  onClose: () => void;
  /** Starts adding them. The dialog closes at once; progress is a notice. */
  onImport: (paths: string[]) => void;
  /** Starts deleting them from disk, the same way. */
  onDelete: (paths: string[]) => void;
}): ReactNode {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();

    return found.filter(
      w =>
        !q ||
        w.branch.toLowerCase().includes(q) ||
        w.path.toLowerCase().includes(q),
    );
  }, [found, query]);

  const at = Math.min(active, Math.max(rows.length - 1, 0));
  const row = rows[at];

  useEffect(() => {
    list.current
      ?.querySelector(`[data-index="${at}"]`)
      ?.scrollIntoView({block: 'nearest'});
  }, [at]);

  const toggle = (path: string) =>
    setPicked(all => {
      const next = new Set(all);
      if (!next.delete(path)) next.add(path);

      return next;
    });

  // Ticks every one shown, or unticks them when they all are.
  const toggleAll = () =>
    setPicked(all => {
      const every = rows.length > 0 && rows.every(w => all.has(w.path));
      const next = new Set(all);

      for (const w of rows) {
        if (every) next.delete(w.path);
        else next.add(w.path);
      }

      return next;
    });

  const add = () => {
    const paths = picked.size ? [...picked] : row ? [row.path] : [];
    if (!paths.length) return;
    onImport(paths);
    onClose();
  };

  // Only ticked ones, never just the highlighted row: deleting is the one action here that can't be undone.
  const remove = () => {
    if (!picked.size) return;
    const n = picked.size;
    const what = n === 1 ? 'this worktree' : `these ${n} worktrees`;
    if (
      !confirm(
        `Delete ${what} from disk?\nTheir folders go. A branch is deleted too when it's merged; one with uncommitted changes is kept.`,
      )
    )
      return;
    onDelete([...picked]);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const n = rows.length;

    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
      e.preventDefault();
      setActive(n ? (at + 1) % n : 0);
    } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) {
      e.preventDefault();
      setActive(n ? (at - 1 + n) % n : 0);
    } else if (e.key === ' ' && row && query === '') {
      // Space ticks while nothing is typed; once a search is going it's part of it.
      e.preventDefault();
      toggle(row.path);
    } else if (e.key === 'a' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      toggleAll();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
  };

  const count = picked.size;
  const canAdd = count > 0 || !!row;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent
        flush
        showCloseButton={false}
        overlayClassName={paletteOverlayClass}
        className={paletteContentClass}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-1.5 px-3 pt-2.5 text-xs text-muted-ink">
          <span className="flex-1">Manage worktrees</span>
          <span className="tabular-nums">
            {count
              ? `${count} of ${found.length} selected`
              : `${found.length} found`}
          </span>
        </div>
        <CommandSearch
          autoFocus
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setActive(0);
          }}
          placeholder="Find a worktree…"
        />
        <div
          ref={list}
          role="listbox"
          aria-multiselectable
          className="max-h-90 overflow-y-auto p-1 [&::-webkit-scrollbar]:w-0"
        >
          {rows.length === 0 && (
            <CommandNote>
              {found.length ? 'No matches' : 'No worktrees left to import'}
            </CommandNote>
          )}
          {rows.map((w, i) => {
            const on = picked.has(w.path);

            return (
              <CommandItem
                key={w.path}
                role="option"
                aria-selected={on}
                data-index={i}
                active={i === at}
                className={paletteItemClass}
                onMouseMove={() => setActive(i)}
                onClick={() => toggle(w.path)}
              >
                <span
                  aria-hidden
                  className={cn(
                    'flex size-3.5 shrink-0 items-center justify-center rounded-(--radius-xs) border',
                    on ? 'border-ink bg-ink text-surface' : 'border-hairline',
                  )}
                >
                  {/* Menu rows tint and size their icons; the tick keeps the box's own. */}
                  {on && <CheckIcon className="size-2.5 text-surface!" />}
                </span>
                <FolderGit2Icon />
                <span className="min-w-0 flex-1 truncate text-left">
                  {w.branch}
                </span>
                {/* Cut from the start, so the folder's own name stays in view. */}
                <CommandMeta
                  className="max-w-[55%] truncate [direction:rtl]"
                  title={w.path}
                >
                  <bdi>{tildify(w.path)}</bdi>
                </CommandMeta>
              </CommandItem>
            );
          })}
        </div>
        <div
          className={cn(menuFooterClass, paletteFooterClass, 'items-center')}
        >
          <KeyHint k="↑↓">Navigate</KeyHint>
          <KeyHint k="space">Select</KeyHint>
          <KeyHint k="⌘A">All</KeyHint>
          <KeyHint k="esc">Close</KeyHint>
          {/* Clickable too, so the keys aren't the only way to finish. With nothing ticked it adds the highlighted one. */}
          {count > 0 && (
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto text-destructive hover:text-destructive"
              onClick={remove}
            >
              Delete {count}
            </Button>
          )}
          <Button
            size="xs"
            className={count > 0 ? undefined : 'ml-auto'}
            disabled={!canAdd}
            onClick={add}
          >
            {count ? `Add ${count}` : 'Add'}
            <span className="opacity-60">↵</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
