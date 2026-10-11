import type { ThreadSummary } from "@shared/types";
import { ArchiveIcon, GitBranchIcon } from "lucide-react";
import { useState } from "react";
import { PencilIcon, SpinnerIcon } from "@/components/icons";
import { Input } from "@/components/ui/input";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import {
  SidebarAction,
  SidebarLabel,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from "./sidebar-parts";

/** A thread in the sidebar. `depth` indents it under a group header. */
export function ThreadRow({
  thread,
  active,
  onOpen,
  depth = 0,
  branch,
  onSwitchBranch,
}: {
  thread: ThreadSummary;
  active: boolean;
  onOpen?: () => void;
  depth?: 0 | 1;
  /** The branch the thread is on, when the project folder has left it: the thread is dimmed and tagged with it. */
  branch?: string | null;
  /** Sets the project folder back to `branch`, so the thread can continue. */
  onSwitchBranch?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(thread.title);

  const startEditing = () => {
    setTitle(thread.title);
    setEditing(true);
  };
  const commit = () => {
    setEditing(false);
    if (title.trim() && title !== thread.title) void window.rokura.renameThread(thread.id, title);
    else setTitle(thread.title);
  };

  return (
    <li>
      <SidebarRow active={active}>
        {editing ? (
          <Input
            // Input's md:text-sm is a variant, so it outranks type-small unless the size is restated at md.
            className={cn(
              "mr-1 h-6 min-w-0 flex-1 rounded-(--radius-xs) border-hairline-strong bg-surface px-1 py-0 type-small text-ink outline-3 outline-focus-ring outline-solid focus-visible:border-hairline-strong md:text-(length:--text-small-size)",
              depth ? "ml-[26px]" : "ml-[7px]",
            )}
            value={title}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setTitle(thread.title);
                setEditing(false);
              }
            }}
          />
        ) : (
          <>
            <SidebarRowMain
              className={depth ? "pl-[30px]" : "pl-[11px]"}
              onClick={() => {
                onOpen?.();
                void window.rokura.openThread(thread.id);
              }}
              onDoubleClick={startEditing}
              title={branch ? `${thread.title}\nOn ${branch}, which the project folder isn't on` : thread.title}
            >
              <SidebarLabel
                className={cn(branch && "text-muted-soft", thread.unread && !active && "font-medium text-ink")}
              >
                {thread.title}
              </SidebarLabel>
              {branch && (
                <span className="flex max-w-20 shrink-0 items-center gap-0.5 rounded-full bg-hairline-soft px-1.5 type-caption leading-4 text-muted-ink">
                  <GitBranchIcon size={9} className="shrink-0" />
                  <span className="truncate">{branch}</span>
                </span>
              )}
              <ThreadStatusMark thread={thread} />
            </SidebarRowMain>
            <SidebarRowActions>
              {branch && onSwitchBranch && (
                <SidebarAction
                  onClick={onSwitchBranch}
                  title={`Switch the project folder to ${branch}`}
                  aria-label={`Switch the project folder to ${branch}`}
                >
                  <GitBranchIcon size={12} />
                </SidebarAction>
              )}
              <SidebarAction onClick={startEditing} title="Rename" aria-label="Rename thread">
                <PencilIcon size={12} />
              </SidebarAction>
              <SidebarAction
                onClick={() => void window.rokura.archiveThreads([thread.id], true)}
                title="Archive"
                aria-label="Archive thread"
              >
                <ArchiveIcon size={12} />
              </SidebarAction>
            </SidebarRowActions>
          </>
        )}
      </SidebarRow>
    </li>
  );
}

function ThreadStatusMark({ thread }: { thread: ThreadSummary }) {
  if (thread.status === "running") return <SpinnerIcon size={12} className="shrink-0 text-muted-ink" />;
  if (thread.status === "waiting")
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-attention shadow-[0_0_0_3px_var(--color-attention-ring)]"
        title="Needs approval"
      />
    );
  if (thread.unread)
    return (
      <span className="flex shrink-0 items-center gap-1.5">
        <SidebarMeta>{relativeTime(thread.updatedAt)}</SidebarMeta>
        <span className="size-2 shrink-0 rounded-full bg-unread" title="Done, not read yet" />
      </span>
    );
  return <SidebarMeta>{relativeTime(thread.updatedAt)}</SidebarMeta>;
}
