import {FileIcon, FolderIcon} from 'lucide-react';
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
  projects = [],
  currentProjectId,
  onSwitchProject,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Paths of the files already open, oldest first. */
  recent: readonly string[];
  onOpen: (path: string) => void;
  /** Every project, for the switcher. */
  projects?: {id: string; name: string}[];
  currentProjectId?: string | null;
  onSwitchProject?: (projectId: string) => void;
}) {
  const currentProject = projects.find(p => p.id === currentProjectId);
  const canSwitch = !!onSwitchProject && projects.length > 1;
  // Showing the project list in place of the files.
  const [picking, setPicking] = useState(false);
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
      setPicking(false);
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
  const fileRows = quickOpenRows(term, recent, current?.paths ?? []);
  const pickRows = projects.filter(p =>
    p.name.toLowerCase().includes(term.toLowerCase()),
  );

  // Like the ⌘K palette: a "Switch project" row on top (naming the current project) opens the project list.
  const switchRow = canSwitch && !term && !picking ? 1 : 0;
  const rows = fileRows;
  const n = picking ? pickRows.length : switchRow + fileRows.length;
  const at = Math.min(active, n - 1);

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

  const chooseProject = (id: string | undefined) => {
    if (!id) return;
    // Back to the file search, now in the new project (like ⌘K's nested lists).
    if (id !== currentProjectId) onSwitchProject?.(id);
    setPicking(false);
    setQuery('');
    setActive(0);
    setFound(undefined);
  };

  const startPicking = () => {
    setPicking(true);
    setQuery('');
    setActive(0);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Ctrl+P is the open shortcut off the Mac, so it isn't an "up" key here.
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(a => (n ? (a + 1) % n : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => (n ? (a - 1 + n) % n : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (picking) chooseProject(pickRows[at]?.id);
      else if (switchRow && at === 0) startPicking();
      else choose(rows[at - switchRow]?.path);
    } else if (e.key === 'Escape' && picking) {
      e.preventDefault();
      e.stopPropagation();
      setPicking(false);
      setQuery('');
      setActive(0);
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
          // Switching project opens a thread whose composer grabs focus; take it back so the keys keep working.
          onBlur={e => {
            const input = e.currentTarget;
            const dialog = input.closest('[role="dialog"]');
            if (!dialog?.contains(e.relatedTarget as Node | null))
              requestAnimationFrame(() => input.isConnected && input.focus());
          }}
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setActive(0);
          }}
          placeholder={
            picking
              ? 'Pick a project…'
              : currentProject
                ? `Search files in ${currentProject.name}…`
                : 'Search files by name…'
          }
        />
        <div
          ref={list}
          className="max-h-90 overflow-y-auto p-1 [&::-webkit-scrollbar]:w-0"
        >
          {switchRow === 1 && (
            <CommandItem
              data-index={0}
              active={at === 0}
              className={paletteItemClass}
              onMouseMove={() => setActive(0)}
              onClick={startPicking}
            >
              <FolderIcon />
              <span className="flex-1 text-left">Switch project</span>
              {currentProject && (
                <CommandMeta>{currentProject.name}</CommandMeta>
              )}
            </CommandItem>
          )}
          {picking &&
            pickRows.map((p, i) => (
              <CommandItem
                key={p.id}
                data-index={i}
                active={i === at}
                className={paletteItemClass}
                onMouseMove={() => setActive(i)}
                onClick={() => chooseProject(p.id)}
              >
                <FolderIcon />
                <span className="flex-1 truncate text-left">{p.name}</span>
                {p.id === currentProjectId && (
                  <CommandMeta>current</CommandMeta>
                )}
              </CommandItem>
            ))}
          {!picking && rows.length === 0 && !switchRow && (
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
          {!picking &&
            rows.map((r, i) => {
              const {name, dir} = splitPath(r.path);

              return (
                <CommandItem
                  key={r.path}
                  data-index={i + switchRow}
                  active={i + switchRow === at}
                  className={paletteItemClass}
                  onMouseMove={() => setActive(i + switchRow)}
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
