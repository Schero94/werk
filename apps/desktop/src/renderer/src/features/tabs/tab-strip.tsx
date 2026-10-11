import type { ToolTab } from "@shared/types";
import { BotIcon, GitMergeIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ChevronRightIcon, PlusIcon, TerminalIcon, XIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const ICONS: Record<ToolTab["kind"], ReactNode> = {
  terminal: <TerminalIcon size={14} className="shrink-0" />,
};

/** Looks like the title bar's breadcrumb items, so the tabs read as the last step of it. Not a window drag handle. */
const TAB =
  "group/tab inline-flex h-7 max-w-[260px] min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-(--radius-sm) px-2 type-small font-medium text-muted-ink transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) [-webkit-app-region:no-drag] hover:bg-floor-hover hover:text-ink";
// A white tile on the floor, like the current section in the rail.
const ACTIVE = "bg-surface text-ink shadow-(--shadow-card-edge) hover:bg-surface";

/**
 * The thread's tabs, in the title bar after the project name: the conversation first, then the checkout's tool tabs,
 * then + to open another. The conversation's own pages (Context, Code Review) show inside its tab. Double-click a tool
 * tab to rename it.
 */
export function TabStrip({
  threadTitle,
  subpage,
  conflicts,
  tabs,
  activeId,
  folders,
  onSelect,
  onNewTerminal,
  onRename,
  onClose,
}: {
  threadTitle: string;
  /** A page of the conversation that's open, e.g. Context; clicking the conversation's tab leaves it. */
  subpage: { label: string; close: () => void } | null;
  /** The checkout is mid-merge or has conflicts, and the page to resolve them isn't open: a tab that opens it. */
  conflicts?: { count: number; open: () => void } | null;
  tabs: ToolTab[];
  /** The tool tab in front, or null for the conversation. */
  activeId: string | null;
  /** The project's folder names, in order; a terminal can start in any of them. */
  folders: string[];
  onSelect: (id: string | null) => void;
  onNewTerminal: (folderIndex: number) => void;
  onRename: (id: string, title: string) => void;
  onClose: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const threadActive = activeId === null;

  return (
    <div role="tablist" className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
      <button
        type="button"
        role="tab"
        aria-selected={threadActive}
        title={threadTitle}
        className={cn(TAB, threadActive && ACTIVE)}
        onClick={() => (threadActive && subpage ? subpage.close() : onSelect(null))}
      >
        <BotIcon size={14} className="shrink-0" />
        <span className="truncate">{threadTitle}</span>
        {threadActive && subpage && (
          <>
            <ChevronRightIcon size={12} className="shrink-0 text-muted-soft" />
            <span className="shrink-0">{subpage.label}</span>
          </>
        )}
      </button>
      {conflicts && (
        <button
          type="button"
          role="tab"
          aria-selected={false}
          title={
            conflicts.count
              ? `${conflicts.count} ${conflicts.count === 1 ? "file has" : "files have"} conflicts. Resolve them`
              : "A merge is waiting to be finished"
          }
          className={cn(TAB, "text-attention hover:text-attention")}
          onClick={conflicts.open}
        >
          <GitMergeIcon size={14} className="shrink-0" />
          <span className="truncate">{conflicts.count ? `Conflicts (${conflicts.count})` : "Finish merge"}</span>
        </button>
      )}
      {tabs.map((t) =>
        renaming === t.id ? (
          <RenameField
            key={t.id}
            initial={t.title}
            onDone={(title) => {
              setRenaming(null);
              if (title && title !== t.title) onRename(t.id, title);
            }}
          />
        ) : (
          <div
            key={t.id}
            role="tab"
            tabIndex={0}
            aria-selected={activeId === t.id}
            title={t.kind === "terminal" ? t.folder.path : undefined}
            className={cn(TAB, "pr-1", activeId === t.id && ACTIVE)}
            onClick={() => onSelect(t.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(t.id);
            }}
            onDoubleClick={() => setRenaming(t.id)}
          >
            {ICONS[t.kind]}
            <span className={cn("truncate", t.kind === "terminal" && t.exited && "text-muted-soft line-through")}>
              {t.title}
            </span>
            <button
              type="button"
              title="Close tab"
              aria-label={`Close ${t.title}`}
              className={cn(
                "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-ink opacity-0 hover:bg-floor-hover hover:text-ink group-hover/tab:opacity-100 focus-visible:opacity-100",
                activeId === t.id && "opacity-100",
              )}
              onClick={(e) => {
                e.stopPropagation();
                onClose(t.id);
              }}
            >
              <XIcon size={11} />
            </button>
          </div>
        ),
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<button type="button" title="New tab" aria-label="New tab" className={cn(TAB, "px-1.5")} />}
        >
          <PlusIcon size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={4} className="min-w-48">
          {/* One entry per kind of tab; a browser would be listed here too. */}
          {folders.length <= 1 ? (
            <DropdownMenuItem onClick={() => onNewTerminal(0)}>
              <TerminalIcon size={14} />
              Terminal
            </DropdownMenuItem>
          ) : (
            folders.map((name, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: folders are addressed by position, and names can repeat.
              <DropdownMenuItem key={i} onClick={() => onNewTerminal(i)}>
                <TerminalIcon size={14} />
                Terminal in {name}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function RenameField({ initial, onDone }: { initial: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: it appears because the user asked to rename the tab.
      autoFocus
      aria-label="Tab name"
      value={value}
      maxLength={100}
      className="h-7 w-36 shrink-0 rounded-(--radius-sm) bg-surface px-2 type-small font-medium text-ink ring-1 ring-hairline-strong outline-none [-webkit-app-region:no-drag]"
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(null);
      }}
    />
  );
}
