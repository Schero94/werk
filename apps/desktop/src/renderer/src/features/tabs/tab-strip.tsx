import {ContextMenu} from '@base-ui/react/context-menu';
import {Menu} from '@base-ui/react/menu';
import {
  ARTIFACT_KIND_LABEL,
  type ArtifactKind,
} from '@rokura/protocol/host-api/artifacts';
import type {ToolTab} from '@rokura/protocol/host-api/types';
import {BotIcon, ChevronDownIcon, CopyIcon, GitMergeIcon} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {
  ChevronRightIcon,
  PlusIcon,
  TerminalIcon,
  XIcon,
} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {menuItemClass, menuPopupClass} from '@/components/ui/menu-styles';
import {ArtifactIcon} from '@/features/artifacts';
import {cn} from '@/lib/utils';

/** A thread's artifact open in a tab, as the strip shows it. */
export interface ArtifactTabItem {
  id: string;
  title: string;
  kind: ArtifactKind;
}

const ICONS: Record<ToolTab['kind'], ReactNode> = {
  terminal: <TerminalIcon size={14} className="shrink-0" />,
};

/** Looks like the title bar's breadcrumb items, so the tabs read as the last step of it. Not a window drag handle. */
const TAB =
  'group/tab inline-flex h-7 max-w-[260px] min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-(--radius-sm) px-2 type-small font-medium text-muted-ink transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) [-webkit-app-region:no-drag] hover:bg-floor-hover hover:text-ink';

// A white tile on the floor, like the current section in the rail.
const ACTIVE =
  'bg-surface text-ink shadow-(--shadow-card-edge) hover:bg-surface';

/**
 * The thread's tabs, in the title bar after the project name: the conversation first, then the thread's artifacts,
 * then the checkout's tool tabs, then + to open another. The conversation's own pages (Context, Code Review) show
 * inside its tab. Double-click a tool tab to rename it.
 */
export function TabStrip({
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
  /** The thread's id; right-clicking the conversation's tab offers to copy it. Absent for a new thread. */
  threadId?: string;
  threadTitle: string;
  /** A page of the conversation that's open, e.g. Context; clicking the conversation's tab leaves it. */
  subpage: {label: string; icon: ReactNode; close: () => void} | null;
  /** The checkout is mid-merge or has conflicts, and the page to resolve them isn't open: a tab that opens it. */
  conflicts?: {count: number; open: () => void} | null;
  /** The thread's artifacts open in tabs. */
  artifacts: ArtifactTabItem[];
  tabs: ToolTab[];
  /** The artifact or tool tab in front, or null for the conversation. */
  activeId: string | null;
  /** The project's folder names, in order; a terminal can start in any of them. */
  folders: string[];
  onSelect: (id: string | null) => void;
  /** Absent when the host can't run terminals; the new-tab menu is hidden then. */
  onNewTerminal?: (folderIndex: number) => void;
  onRename: (id: string, title: string) => void;
  onClose: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const threadActive = activeId === null;
  const conversationActive = threadActive && !subpage;

  return (
    <div
      role="tablist"
      className="flex min-w-0 items-center gap-0.5 overflow-x-auto"
    >
      <ContextMenu.Root disabled={!threadId}>
        <ContextMenu.Trigger
          render={
            <button
              type="button"
              role="tab"
              aria-selected={conversationActive}
              title={threadTitle}
              className={cn(TAB, conversationActive && ACTIVE)}
              onClick={() => {
                subpage?.close();
                onSelect(null);
              }}
            />
          }
        >
          <BotIcon size={14} className="shrink-0" />
          <span className="truncate">{threadTitle}</span>
        </ContextMenu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="isolate z-50 outline-none">
            <Menu.Popup className={cn('z-50 min-w-40', menuPopupClass)}>
              <Menu.Item
                className={menuItemClass}
                onClick={() =>
                  threadId && void navigator.clipboard.writeText(threadId)
                }
              >
                <CopyIcon size={14} />
                Copy thread ID
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </ContextMenu.Root>
      {subpage && (
        <>
          <ChevronRightIcon
            size={12}
            className="mx-1.5 shrink-0 text-muted-soft"
            aria-hidden
          />
          <Tab
            title={subpage.label}
            icon={subpage.icon}
            active={threadActive}
            onSelect={() => onSelect(null)}
            onClose={subpage.close}
          />
        </>
      )}
      {conflicts && (
        <button
          type="button"
          role="tab"
          aria-selected={false}
          title={
            conflicts.count
              ? `${conflicts.count} ${conflicts.count === 1 ? 'file has' : 'files have'} conflicts. Resolve them`
              : 'A merge is waiting to be finished'
          }
          className={cn(TAB, 'text-attention hover:text-attention')}
          onClick={conflicts.open}
        >
          <GitMergeIcon size={14} className="shrink-0" />
          <span className="truncate">
            {conflicts.count
              ? `Conflicts (${conflicts.count})`
              : 'Finish merge'}
          </span>
        </button>
      )}
      {artifacts.length > 0 && (
        <ChevronRightIcon
          size={12}
          className="mx-1.5 shrink-0 text-muted-soft"
          aria-hidden
        />
      )}
      <TabGroup
        label="Artifacts in this thread"
        items={artifacts.map(t => ({
          id: t.id,
          title: t.title,
          note: ARTIFACT_KIND_LABEL[t.kind],
          icon: <ArtifactIcon kind={t.kind} />,
        }))}
        activeId={activeId}
        onSelect={onSelect}
        onClose={onClose}
      />
      {/* With no artifacts, the terminals take the breadcrumb chevron after the conversation, like artifacts do. */}
      {artifacts.length === 0 && tabs.length > 0 && (
        <ChevronRightIcon
          size={12}
          className="mx-1.5 shrink-0 text-muted-soft"
          aria-hidden
        />
      )}
      {artifacts.length > 0 && tabs.length > 0 && (
        <span
          aria-hidden
          className="mx-1 h-4 w-px shrink-0 bg-hairline-strong"
        />
      )}
      {renaming && tabs.some(t => t.id === renaming) ? (
        <RenameField
          initial={tabs.find(t => t.id === renaming)?.title ?? ''}
          onDone={title => {
            const t = tabs.find(x => x.id === renaming);
            setRenaming(null);
            if (t && title && title !== t.title) onRename(t.id, title);
          }}
        />
      ) : (
        <TabGroup
          label="Terminals in this checkout"
          items={tabs.map(t => ({
            id: t.id,
            title: t.title,
            tooltip: t.kind === 'terminal' ? t.folder.path : undefined,
            icon: ICONS[t.kind],
            ended: t.kind === 'terminal' && t.exited,
          }))}
          activeId={activeId}
          onSelect={onSelect}
          onRename={setRenaming}
          onClose={onClose}
        />
      )}
      {onNewTerminal && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                title="New tab"
                aria-label="New tab"
                className={cn(TAB, 'ml-1 px-1.5')}
              />
            }
          >
            <PlusIcon size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={4}
            className="min-w-48"
          >
            {/* One entry per kind of tab; a browser would be listed here too. */}
            {folders.length <= 1 ? (
              <DropdownMenuItem onClick={() => onNewTerminal(0)}>
                <TerminalIcon size={14} />
                Terminal
              </DropdownMenuItem>
            ) : (
              folders.map((name, i) => (
                // Folders are addressed by position, and names can repeat.
                <DropdownMenuItem key={i} onClick={() => onNewTerminal(i)}>
                  <TerminalIcon size={14} />
                  Terminal in {name}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

interface GroupItem {
  id: string;
  title: string;
  tooltip?: string;
  icon: ReactNode;
  ended?: boolean;
  /** Shown muted after the title in the menu, e.g. the artifact's kind. */
  note?: string;
}

/**
 * One kind of tab (the thread's artifacts, or the checkout's terminals) as a single tab, so the strip keeps its width
 * however many are open. With several, it shows the one in front, or the last one shown, and a count that opens a
 * menu of them all.
 */
function TabGroup({
  label,
  items,
  activeId,
  onSelect,
  onRename,
  onClose,
}: {
  label: string;
  items: GroupItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onRename?: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const [last, setLast] = useState<string | null>(null);
  const inGroup = items.find(t => t.id === activeId);
  if (inGroup && last !== inGroup.id) setLast(inGroup.id);
  const front =
    inGroup ?? items.find(t => t.id === last) ?? items[items.length - 1];

  if (!front) return null;

  const menu = items.length > 1 && (
    // The menu renders in a portal, but React still bubbles its events to the tab: keep them from selecting it.
    // role="presentation": it only stops events, and isn't a control itself.
    <span
      role="presentation"
      className="contents"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              title={label}
              aria-label={`${label}: ${items.length} open`}
              className="-ml-1 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-ink hover:bg-floor-hover hover:text-ink"
            />
          }
        >
          <ChevronDownIcon size={12} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={6} className="min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{label}</DropdownMenuLabel>
            {items.map(t => (
              <DropdownMenuItem
                key={t.id}
                title={t.tooltip ?? t.title}
                onClick={() => onSelect(t.id)}
              >
                {t.icon}
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    t.id === front.id && 'font-medium text-ink',
                    t.ended && 'text-muted-soft line-through',
                  )}
                >
                  {t.title}
                </span>
                {t.note && (
                  <span className="shrink-0 type-caption text-muted-ink">
                    {t.note}
                  </span>
                )}
                <button
                  type="button"
                  title="Close tab"
                  aria-label={`Close ${t.title}`}
                  className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-ink hover:bg-floor-hover hover:text-ink"
                  onClick={e => {
                    e.stopPropagation();
                    onClose(t.id);
                  }}
                >
                  <XIcon size={11} />
                </button>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );

  return (
    <Tab
      title={front.title}
      tooltip={front.tooltip}
      icon={front.icon}
      ended={front.ended}
      active={front.id === activeId}
      onSelect={() => onSelect(front.id)}
      onRename={onRename && (() => onRename(front.id))}
      onClose={() => onClose(front.id)}
      count={items.length > 1 ? items.length : undefined}
      menu={menu}
    />
  );
}

/** One closable tab after the conversation's. */
function Tab({
  title,
  tooltip,
  icon,
  ended,
  active,
  onSelect,
  onRename,
  onClose,
  count,
  menu,
}: {
  title: string;
  tooltip?: string;
  icon: ReactNode;
  /** What it ran has ended, e.g. a terminal's shell. */
  ended?: boolean;
  active: boolean;
  onSelect: () => void;
  /** Absent: the tab can't be renamed. */
  onRename?: () => void;
  onClose: () => void;
  /** How many tabs the group holds, shown as a badge on the icon. */
  count?: number;
  /** The group's switcher, after the close button. */
  menu?: ReactNode;
}) {
  return (
    <div
      role="tab"
      tabIndex={0}
      aria-selected={active}
      title={tooltip ?? title}
      className={cn(TAB, 'pr-1', active && ACTIVE)}
      onClick={onSelect}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') onSelect();
      }}
      onDoubleClick={onRename}
    >
      <span className="relative inline-flex shrink-0">
        {icon}
        {count && (
          <span className="absolute -top-1.5 -right-2 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-muted-ink px-1 text-[9px] leading-none font-semibold text-surface tabular-nums ring-2 ring-floor">
            {count}
          </span>
        )}
      </span>
      <span
        className={cn(
          'truncate',
          count && 'ml-1',
          ended && 'text-muted-soft line-through',
        )}
      >
        {title}
      </span>
      <button
        type="button"
        title="Close tab"
        aria-label={`Close ${title}`}
        className={cn(
          'inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-ink opacity-0 hover:bg-floor-hover hover:text-ink group-hover/tab:opacity-100 focus-visible:opacity-100',
          active && !count && 'opacity-100',
        )}
        onClick={e => {
          e.stopPropagation();
          onClose();
        }}
      >
        <XIcon size={11} />
      </button>
      {menu}
    </div>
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
      className="h-7 w-36 shrink-0 rounded-(--radius-sm) bg-surface px-2 type-small font-medium text-ink ring-1 ring-hairline-strong outline-none [-webkit-app-region:no-drag]"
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
