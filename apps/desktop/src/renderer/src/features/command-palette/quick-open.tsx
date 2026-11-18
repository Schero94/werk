import {FileIcon} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';

import {
  CommandFooter,
  CommandItem,
  CommandMeta,
  CommandNote,
  CommandSearch,
} from '@/components/ui/command';
import {Dialog, DialogContent} from '@/components/ui/dialog';
import {host} from '@/lib/host';

import {
  paletteContentClass,
  paletteFooterClass,
  paletteItemClass,
  paletteOverlayClass,
} from './command-palette';
import {quickOpenRows, splitPath} from './quick-open-logic';

/** ⌘P: jump to a project file by name. Same look as the ⌘K palette. */
export function QuickOpen({
  open,
  onOpenChange,
  recent,
  onOpen,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Paths of the files already open, oldest first. */
  recent: readonly string[];
  onOpen: (path: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // What the search found, and for which term; results of an older term are never shown.
  const [found, setFound] = useState<{
    term: string;
    paths: string[];
    error?: boolean;
  }>();
  const list = useRef<HTMLDivElement>(null);

  // Each opening starts with an empty search.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery('');
      setActive(0);
      setFound(undefined);
    }
  }

  const term = query.trim();
  useEffect(() => {
    if (!open || !term) return;
    let live = true;
    const timer = setTimeout(() => {
      host.searchFiles('', term).then(
        paths => live && setFound({term, paths}),
        () => live && setFound({term, paths: [], error: true}),
      );
    }, 120);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, term]);

  const current = found?.term === term ? found : undefined;
  const rows = quickOpenRows(term, recent, current?.paths ?? []);
  const at = Math.min(active, rows.length - 1);

  useEffect(() => {
    list.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({block: 'nearest'});
  }, [at]);

  const choose = (path: string | undefined) => {
    if (!path) return;
    onOpenChange(false);
    onOpen(path);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const n = rows.length;
    // Ctrl+P is the open shortcut off the Mac, so it isn't an "up" key here.
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(a => (n ? (a + 1) % n : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => (n ? (a - 1 + n) % n : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(rows[at]?.path);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        flush
        showCloseButton={false}
        overlayClassName={paletteOverlayClass}
        className={paletteContentClass}
        onKeyDown={onKeyDown}
      >
        <CommandSearch
          autoFocus
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setActive(0);
          }}
          placeholder="Search files by name…"
        />
        <div
          ref={list}
          className="max-h-90 overflow-y-auto p-1 [&::-webkit-scrollbar]:w-0"
        >
          {rows.length === 0 && (
            <CommandNote>
              {!term
                ? 'Type to search files by name.'
                : !current
                  ? 'Searching…'
                  : current.error
                    ? 'Search failed.'
                    : 'No matching files'}
            </CommandNote>
          )}
          {rows.map((r, i) => {
            const {name, dir} = splitPath(r.path);

            return (
              <CommandItem
                key={r.path}
                data-index={i}
                active={i === at}
                className={paletteItemClass}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(r.path)}
              >
                <FileIcon />
                <span className="flex min-w-0 flex-1 items-baseline gap-2 text-left">
                  <span className="shrink-0">{name}</span>
                  {dir && (
                    <span className="truncate text-xs text-muted-ink">
                      {dir}
                    </span>
                  )}
                </span>
                {r.recent && <CommandMeta>recently opened</CommandMeta>}
              </CommandItem>
            );
          })}
        </div>
        <CommandFooter
          className={paletteFooterClass}
          keys={[
            ['↑↓', 'Navigate'],
            ['↵', 'Open'],
            ['esc', 'Close'],
          ]}
        />
      </DialogContent>
    </Dialog>
  );
}
