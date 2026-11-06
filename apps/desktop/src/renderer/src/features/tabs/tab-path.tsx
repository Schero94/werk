import {
  ARTIFACT_KIND_LABEL,
  type ArtifactKind,
} from '@rokura/protocol/host-api/artifacts';
import type {ToolTab} from '@rokura/protocol/host-api/types';
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  GitMergeIcon,
  PencilIcon,
} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {PlusIcon, TerminalIcon, XIcon} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {ArtifactIcon} from '@/features/artifacts';
import {cn} from '@/lib/utils';

/** A thread's artifact open in a tab, as the path shows it. */
export interface ArtifactTabItem {
  id: string;
  title: string;
  kind: ArtifactKind;
}

/** Matches the title bar's breadcrumb items, so the path reads as one line. */
const ITEM =
  'inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-(--radius-sm) px-2 type-small font-medium text-muted-ink [&_svg]:shrink-0';

const LINK =
  'cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink [-webkit-app-region:no-drag]';

interface PathItem {
  id: string;
  title: string;
  icon: ReactNode;
  note?: string;
  /** Tool tabs can be renamed; artifacts take their title from the thread. */
  renamable: boolean;
}

/**
 * The end of the title bar's path, Linear-style: the thread, then the open page or tab as the current step. The
 * current step is the one menu: it switches between what's open, opens a terminal, and acts on what's shown.
 */
export function TabPath({
  threadId,
  threadTitle,
  subpage,
  conflicts,
  artifacts,
  tabs,
  activeId,
  folders,
  onSelect,
  onNewTerminal,
  onRename,
  onClose,
}: {
  /** The thread's id, which the menu copies. Absent for a new thread. */
  threadId?: string;
  threadTitle: string;
  /** A page of the conversation that's open, e.g. Context; clicking the thread's step leaves it. */
  subpage: {label: string; icon: ReactNode; close: () => void} | null;
  /** The checkout is mid-merge or has conflicts, and the page to resolve them isn't open: a step that opens it. */
  conflicts?: {count: number; open: () => void} | null;
  /** The thread's artifacts open in tabs. */
  artifacts: ArtifactTabItem[];
  tabs: ToolTab[];
  /** The artifact or tool tab in front, or null for the conversation. */
  activeId: string | null;
  /** The project's folder names, in order; a terminal can start in any of them. */
  folders: string[];
  onSelect: (id: string | null) => void;
  /** Absent when the host can't run terminals; the new-terminal entries are hidden then. */
  onNewTerminal?: (folderIndex: number) => void;
  onRename: (id: string, title: string) => void;
  onClose: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const items: PathItem[] = [
    ...artifacts.map(a => ({
      id: a.id,
      title: a.title,
      note: ARTIFACT_KIND_LABEL[a.kind],
      icon: <ArtifactIcon kind={a.kind} size={14} />,
      renamable: false,
    })),
    ...tabs.map(t => ({
      id: t.id,
      title: t.title,
      icon: <TerminalIcon size={14} />,
      renamable: true,
    })),
  ];

  const active = items.find(i => i.id === activeId);
  const current = active
    ? {title: active.title, icon: active.icon}
    : subpage && {title: subpage.label, icon: subpage.icon};

  return (
    <>
      {current ? (
        <>
          <button
            type="button"
            title={threadTitle}
            className={cn(ITEM, LINK, 'max-w-[300px]')}
            onClick={() => (active ? onSelect(null) : subpage?.close())}
          >
            <span className="truncate">{threadTitle}</span>
          </button>
          <Separator />
          {renaming && active ? (
            <RenameField
              initial={active.title}
              onDone={title => {
                setRenaming(false);
                if (title && title !== active.title) onRename(active.id, title);
              }}
            />
          ) : (
            menu(
              <>
                {current.icon}
                <span className="truncate">{current.title}</span>
              </>,
              'max-w-[260px]',
            )
          )}
        </>
      ) : (
        menu(<span className="truncate">{threadTitle}</span>, 'max-w-[380px]')
      )}
      {conflicts && (
        <button
          type="button"
          title={
            conflicts.count
              ? `${conflicts.count} ${conflicts.count === 1 ? 'file has' : 'files have'} conflicts. Resolve them`
              : 'A merge is waiting to be finished'
          }
          className={cn(ITEM, LINK, 'text-attention hover:text-attention')}
          onClick={conflicts.open}
        >
          <GitMergeIcon size={14} />
          <span className="truncate">
            {conflicts.count
              ? `Conflicts (${conflicts.count})`
              : 'Finish merge'}
          </span>
        </button>
      )}
    </>
  );

  /** The current step, as the trigger of the thread's one menu. */
  function menu(label: ReactNode, width: string) {
    const others = items.filter(i => i !== active).length;

    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              title={others ? `${others} more open in this thread` : undefined}
              className={cn(ITEM, LINK, 'gap-1 text-ink', width)}
            />
          }
        >
          {label}
          {others > 0 && (
            <span className="ml-0.5 shrink-0 text-muted-soft">+{others}</span>
          )}
          <ChevronDownIcon size={12} className="text-muted-soft" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {items.length > 0 && (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel>Open in this thread</DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => {
                    subpage?.close();
                    onSelect(null);
                  }}
                >
                  <BotIcon size={14} />
                  <span className="truncate">{threadTitle}</span>
                  {!active && <CheckIcon size={14} className="ml-auto" />}
                </DropdownMenuItem>
                {items.map(i => (
                  <DropdownMenuItem key={i.id} onClick={() => onSelect(i.id)}>
                    {i.icon}
                    <span className="truncate">{i.title}</span>
                    {i === active ? (
                      <CheckIcon size={14} className="ml-auto" />
                    ) : (
                      i.note && (
                        <span className="ml-auto pl-3 text-muted-soft">
                          {i.note}
                        </span>
                      )
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          )}
          {onNewTerminal && (
            <>
              {/* Folders are addressed by position, and names can repeat. */}
              {folders.length <= 1 ? (
                <DropdownMenuItem onClick={() => onNewTerminal(0)}>
                  <PlusIcon size={14} />
                  New terminal
                </DropdownMenuItem>
              ) : (
                folders.map((name, i) => (
                  <DropdownMenuItem key={i} onClick={() => onNewTerminal(i)}>
                    <PlusIcon size={14} />
                    New terminal in {name}
                  </DropdownMenuItem>
                ))
              )}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            disabled={!threadId}
            onClick={() =>
              threadId && void navigator.clipboard.writeText(threadId)
            }
          >
            <CopyIcon size={14} />
            Copy thread ID
          </DropdownMenuItem>
          {active?.renamable && (
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <PencilIcon size={14} />
              Rename {active.title}
            </DropdownMenuItem>
          )}
          {active && (
            <DropdownMenuItem onClick={() => onClose(active.id)}>
              <XIcon size={14} />
              Close {active.title}
            </DropdownMenuItem>
          )}
          {!active && subpage && (
            <DropdownMenuItem onClick={subpage.close}>
              <XIcon size={14} />
              Close {subpage.label}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
}

function Separator() {
  return (
    <span aria-hidden className="mx-0.5 shrink-0 text-muted-soft select-none">
      /
    </span>
  );
}

function RenameField({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (title: string | null) => void;
}) {
  const [value, setValue] = useState(initial);

  return (
    <input
      // It appears because the user asked to rename the tab.
      autoFocus
      aria-label="Tab name"
      value={value}
      maxLength={100}
      className="h-7 w-44 shrink-0 rounded-(--radius-sm) bg-surface px-2 type-small font-medium text-ink ring-1 ring-hairline-strong outline-none [-webkit-app-region:no-drag]"
      onChange={e => setValue(e.target.value)}
      onFocus={e => e.target.select()}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') onDone(null);
      }}
    />
  );
}
