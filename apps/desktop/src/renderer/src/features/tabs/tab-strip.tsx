import {
  ARTIFACT_KIND_LABEL,
  type ArtifactKind,
} from '@n8n-loop/protocol/host-api/artifacts';
import {canOpenInBrowser} from '@n8n-loop/protocol/host-api/preview';
import {CopyIcon, GlobeIcon, MessageSquareIcon} from 'lucide-react';
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';

import {revealLabel} from '@/components/file-paths';
import {FolderIcon, PlusIcon, TerminalIcon, XIcon} from '@/components/icons';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {ArtifactIcon} from '@/features/artifacts';
import {host, local as localApi} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';
import {cn} from '@/lib/utils';

import {RenameField} from './tab-path';

/** Where a tab's file or saved `show_page` HTML sits on this computer, for its right-click menu. */
export type StripMenuTarget =
  | {kind: 'file'; path: string; unsavedNew?: boolean}
  | {kind: 'page'; threadId: string; callId: string; file: string};

/** Something the thread has open in a tab: an artifact, file, command, browser page or terminal. */
export interface StripItem {
  id: string;
  title: string;
  kind: ArtifactKind | 'terminal';
  /** Told apart by this when another tab has the same title, e.g. a file's folder. */
  hint?: string;
  /** A file with unsaved edits: a dot where the close button goes, until the tab is hovered. */
  unsaved?: boolean;
  /** Right-click file actions on local hosts (Copy full path, Open in browser, Reveal in Finder). */
  menu?: StripMenuTarget;
}

/** A page of the conversation that's open (Context, Code Review, …): a tab of its own until it's closed. */
export interface StripPage {
  id: string;
  label: string;
  icon: ReactNode;
  /** In front, rather than kept behind the chat or another tab. */
  shown: boolean;
  show: () => void;
  close: () => void;
}

/** The strip's bottom line, drawn by everything but the tab in front, which stays open to the page below. */
const LINE = 'shadow-[inset_0_-1px_0_var(--color-hairline-soft)]';

const TAB =
  'group/tab relative flex h-full max-w-[220px] min-w-0 shrink-0 cursor-pointer items-center gap-1.5 border-r border-hairline-soft px-3 type-small outline-none transition-colors duration-(--duration-fast) ease-(--ease-out) focus-visible:text-ink [&_svg]:shrink-0';

/** How much of a long title's end stays in view when it's cut, so `component-with-a-long-name.tsx` keeps `name.tsx`. */
const TAIL = 8;

/**
 * What the thread has open, as tabs along the top of the page: the chat first, then everything else in the order it
 * was opened, and the pages of the conversation (Context, Code Review, …) that are open. Chat and + stay in view
 * however many tabs there are; the tabs between them scroll.
 */
export function TabStrip({
  items,
  activeId,
  pages,
  onChat,
  onSelect,
  onNewArtifact,
  onRename,
  onClose,
}: {
  items: StripItem[];
  /** The tab in front, or null for the chat or the page. */
  activeId: string | null;
  pages: StripPage[];
  onChat: () => void;
  onSelect: (id: string) => void;
  onNewArtifact: () => void;
  onRename: (id: string, title: string) => void;
  onClose: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const active = items.find(i => i.id === activeId) ?? null;
  const pageInFront = active ? undefined : pages.find(p => p.shown);
  const chatInFront = !active && !pageInFront;

  // Tabs that share a title show what tells them apart.
  const titles = new Map<string, number>();
  for (const i of items) titles.set(i.title, (titles.get(i.title) ?? 0) + 1);

  // The tab in front scrolls into view, e.g. one just opened past the strip's end.
  // Also when the tabs change (another thread) or the strip narrows.
  const frontKey = active?.id ?? pageInFront?.id ?? null;
  const order = items.map(i => i.id).join('\n');
  useEffect(() => {
    const box = scroller.current;
    if (!frontKey || !box) return;

    const reveal = () => {
      const tab = box.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!tab) return;
      const t = tab.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (t.left < b.left) box.scrollLeft -= b.left - t.left;
      else if (t.right > b.right) box.scrollLeft += t.right - b.right;
    };

    reveal();
    const seen = new ResizeObserver(reveal);
    seen.observe(box);

    return () => seen.disconnect();
  }, [frontKey, order]);

  return (
    <div
      role="tablist"
      aria-label="Open in this thread"
      className="flex h-9 shrink-0 items-stretch [background:var(--color-canvas)]"
    >
      {/* Padded so its icon lines up with the project's icon in the breadcrumb above (the bar's 8px inset, its 2px gap
          and the crumb's 8px padding). */}
      <Tab
        className="px-4.5"
        selected={chatInFront}
        title="Chat"
        icon={<MessageSquareIcon size={14} />}
        onSelect={onChat}
      />
      <div
        ref={scroller}
        // A mouse wheel scrolls the tabs sideways.
        onWheel={e => {
          if (e.deltaX === 0 && scroller.current)
            scroller.current.scrollLeft += e.deltaY;
        }}
        className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]"
      >
        {items.map(i =>
          renaming === i.id ? (
            <div key={i.id} className={cn(TAB, 'px-1.5', LINE)}>
              <RenameField
                initial={i.title}
                onDone={title => {
                  setRenaming(null);
                  if (title && title !== i.title) onRename(i.id, title);
                }}
              />
            </div>
          ) : (
            <WithTabMenu key={i.id} menu={i.menu}>
              <Tab
                shrinks
                selected={i === active}
                title={i.title}
                hint={(titles.get(i.title) ?? 0) > 1 ? i.hint : undefined}
                note={
                  i.unsaved
                    ? 'Unsaved changes'
                    : i.kind === 'terminal'
                      ? 'Terminal'
                      : ARTIFACT_KIND_LABEL[i.kind]
                }
                unsaved={i.unsaved}
                icon={
                  i.kind === 'terminal' ? (
                    <TerminalIcon size={14} />
                  ) : (
                    <ArtifactIcon kind={i.kind} size={14} />
                  )
                }
                onSelect={() => onSelect(i.id)}
                onRename={
                  i.kind === 'terminal' ? () => setRenaming(i.id) : undefined
                }
                onClose={() => onClose(i.id)}
              />
            </WithTabMenu>
          ),
        )}
        {pages.map(p => (
          <Tab
            key={p.id}
            shrinks
            selected={p === pageInFront}
            title={p.label}
            icon={p.icon}
            onSelect={p.show}
            onClose={p.close}
          />
        ))}
      </div>
      <button
        type="button"
        aria-label="New artefact"
        title="New artefact"
        onClick={onNewArtifact}
        className={cn(
          'grid w-9 shrink-0 cursor-pointer place-items-center text-muted-ink outline-none transition-colors duration-(--duration-fast) hover:bg-floor-hover hover:text-ink focus-visible:bg-floor-hover',
          LINE,
        )}
      >
        <PlusIcon size={14} />
      </button>
      <div className={cn('min-w-0 flex-1', LINE)} />
    </div>
  );
}

/**
 * Right-click menu on a file or `show_page` tab header when the host runs on this machine: Copy full path, Open in
 * browser (when a browser renders the file itself), and Reveal in Finder / Show in Explorer / Show in folder.
 */
function WithTabMenu({
  menu,
  children,
}: {
  menu?: StripMenuTarget;
  children: ReactElement;
}) {
  const local = localApi();
  if (!menu) return children;
  if (!local && menu.kind !== 'file') return children;

  const browser =
    local &&
    (menu.kind === 'page' || (!menu.unsavedNew && canOpenInBrowser(menu.path)));

  const copyPath = async () => {
    try {
      const fullPath = !local
        ? menu.kind === 'file'
          ? menu.path
          : null
        : menu.kind === 'file'
          ? await local.filePath(menu.path)
          : await local.pagePath(menu.threadId, menu.callId, menu.file);

      if (!fullPath) {
        notify("Couldn't find the file on disk", 'error');

        return;
      }

      await navigator.clipboard.writeText(fullPath);
      notify('Copied path');
    } catch (err) {
      notify(`Couldn't copy path: ${ipcErrorMessage(err)}`, 'error');
    }
  };

  const open = async (action: 'browser' | 'reveal') => {
    if (!local) return;

    try {
      if (menu.kind === 'file') await local.openFile(menu.path, action);
      else await local.openPage(menu.threadId, menu.callId, menu.file, action);
    } catch (err) {
      notify(ipcErrorMessage(err), 'error');
    }
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent>
        <ContextMenuItem onClick={() => void copyPath()}>
          <CopyIcon />
          {local ? 'Copy full path' : 'Copy path'}
        </ContextMenuItem>
        {browser && (
          <ContextMenuItem onClick={() => void open('browser')}>
            <GlobeIcon />
            Open in browser
          </ContextMenuItem>
        )}
        {local && (
          <ContextMenuItem onClick={() => void open('reveal')}>
            <FolderIcon />
            {revealLabel(host.platform)}
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** One tab: in front it joins the page below it; behind it, the close button shows on hover. */
function Tab({
  className,
  shrinks,
  selected,
  title,
  hint,
  note,
  unsaved,
  icon,
  onSelect,
  onRename,
  onClose,
  ...rest
}: {
  className?: string;
  /** Narrows, like a browser's tabs, before the strip has to scroll. */
  shrinks?: boolean;
  selected: boolean;
  title: string;
  hint?: string;
  note?: string;
  unsaved?: boolean;
  icon: ReactNode;
  onSelect: () => void;
  onRename?: () => void;
  onClose?: () => void;
} & Omit<
  React.ComponentPropsWithoutRef<'div'>,
  'children' | 'title' | 'onSelect'
>) {
  // A long title is cut in the middle, keeping its end (a file's extension, a terminal's number).
  const cut = title.length > TAIL * 2;
  const head = cut ? title.slice(0, -TAIL) : title;
  const tail = cut ? title.slice(-TAIL) : '';

  return (
    <div
      {...rest}
      role="tab"
      tabIndex={0}
      aria-selected={selected}
      aria-label={title}
      title={[
        [title, hint, note].filter(Boolean).join(' · '),
        onRename && 'Double-click to rename.',
      ]
        .filter(Boolean)
        .join('\n')}
      onClick={e => {
        rest.onClick?.(e);
        if (!e.defaultPrevented) onSelect();
      }}
      onDoubleClick={e => {
        rest.onDoubleClick?.(e);
        onRename?.();
      }}
      // Middle-click closes, as in a browser.
      onAuxClick={e => {
        rest.onAuxClick?.(e);

        if (e.button === 1 && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
      onKeyDown={e => {
        rest.onKeyDown?.(e);

        if (!e.defaultPrevented && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        TAB,
        shrinks && 'shrink min-w-[96px]',
        onClose && 'pr-1.5',
        selected
          ? 'font-medium text-ink [background:var(--color-surface)]'
          : cn('text-muted-ink hover:bg-floor-hover hover:text-ink', LINE),
        className,
      )}
    >
      {icon}
      <span className="flex min-w-0 whitespace-pre">
        <span className="truncate">{head}</span>
        {tail && <span className="shrink-0">{tail}</span>}
      </span>
      {hint && (
        <span className="max-w-[80px] min-w-0 shrink truncate font-normal text-muted-soft">
          {hint}
        </span>
      )}
      {onClose && (
        <button
          type="button"
          aria-label={`Close ${title}`}
          title={`Close ${title}`}
          onClick={e => {
            e.stopPropagation();
            onClose();
          }}
          className={cn(
            'ml-0.5 grid size-5 shrink-0 cursor-pointer place-items-center rounded-(--radius-sm) text-muted-soft outline-none hover:bg-floor-hover hover:text-ink focus-visible:opacity-100',
            !selected &&
              !unsaved &&
              'opacity-0 group-hover/tab:opacity-100 max-md:opacity-100',
          )}
        >
          {unsaved ? (
            <>
              <span className="size-2 rounded-full bg-current group-hover/tab:hidden" />
              <XIcon size={12} className="hidden group-hover/tab:block" />
            </>
          ) : (
            <XIcon size={12} />
          )}
        </button>
      )}
    </div>
  );
}
