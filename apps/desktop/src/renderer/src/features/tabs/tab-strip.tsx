import type { ToolTab } from "@shared/types";
import { MessageSquareIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { PlusIcon, TerminalIcon, XIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const ICONS: Record<ToolTab["kind"], ReactNode> = {
  terminal: <TerminalIcon size={13} className="shrink-0" />,
};

const TAB =
  "group/tab inline-flex h-7 max-w-[220px] min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-(--radius-sm) px-2 type-small text-muted-ink transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-card hover:text-ink";

/**
 * The tabs above a thread: its conversation first, then the checkout's tool tabs, then + to open another. Double-click
 * a tool tab to rename it.
 */
export function TabStrip({
  threadTitle,
  tabs,
  activeId,
  folders,
  onSelect,
  onNewTerminal,
  onRename,
  onClose,
}: {
  threadTitle: string;
  tabs: ToolTab[];
  /** The tool tab being shown, or null for the conversation. */
  activeId: string | null;
  /** The project's folder names, in order; a terminal can start in any of them. */
  folders: string[];
  onSelect: (id: string | null) => void;
  onNewTerminal: (folderIndex: number) => void;
  onRename: (id: string, title: string) => void;
  onClose: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);

  return (
    <div role="tablist" className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto px-3">
      <button
        type="button"
        role="tab"
        aria-selected={activeId === null}
        className={cn(TAB, activeId === null && "bg-surface-card text-ink")}
        onClick={() => onSelect(null)}
      >
        <MessageSquareIcon size={13} className="shrink-0" />
        <span className="truncate">{threadTitle}</span>
      </button>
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
            className={cn(TAB, "pr-1", activeId === t.id && "bg-surface-card text-ink")}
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
                "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-ink opacity-0 hover:bg-surface-strong hover:text-ink group-hover/tab:opacity-100 focus-visible:opacity-100",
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
          <PlusIcon size={13} />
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
      className="h-7 w-36 shrink-0 rounded-(--radius-sm) bg-surface px-2 type-small text-ink ring-1 ring-hairline-strong outline-none"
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
