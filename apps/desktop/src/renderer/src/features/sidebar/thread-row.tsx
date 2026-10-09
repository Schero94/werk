import type { ThreadSummary } from "@shared/types";
import { ArchiveIcon } from "lucide-react";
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
}: {
  thread: ThreadSummary;
  active: boolean;
  onOpen?: () => void;
  depth?: 0 | 1;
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
              depth ? "ml-[37px]" : "ml-[25px]",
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
              className={depth ? "pl-[41px]" : "pl-[29px]"}
              onClick={() => {
                onOpen?.();
                void window.rokura.openThread(thread.id);
              }}
              onDoubleClick={startEditing}
              title={thread.title}
            >
              <SidebarLabel className={cn(thread.unread && !active && "font-medium text-ink")}>
                {thread.title}
              </SidebarLabel>
              <ThreadStatusMark thread={thread} />
            </SidebarRowMain>
            <SidebarRowActions>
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
