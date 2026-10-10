import type { PullThread } from "@shared/types";
import { CheckIcon, ChevronRightIcon, LoaderIcon } from "lucide-react";
import { useState } from "react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { ipcErrorMessage } from "@/lib/ipc-error";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { Avatar, CARD, FIELD } from "./parts";

export interface ThreadActions {
  reply: (thread: PullThread, body: string) => Promise<void>;
  resolve: (thread: PullThread, resolved: boolean) => Promise<void>;
}

/** A conversation on lines of a file, as GitHub shows it under the code: comments, a reply box, and resolving. */
export function ThreadCard({ thread, actions }: { thread: PullThread; actions: ThreadActions }) {
  // Resolved conversations start folded, as on GitHub.
  const [open, setOpen] = useState(!thread.resolved);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"reply" | "resolve" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = thread.comments[0];

  const run = async (kind: "reply" | "resolve", action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
      if (kind === "reply") {
        setText("");
        setReplying(false);
      }
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const reply = () => text.trim() && void run("reply", () => actions.reply(thread, text.trim()));

  return (
    <div className={cn("overflow-hidden text-[13px] shadow-(--shadow-sm)", CARD)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left type-caption text-muted-ink hover:bg-surface-soft",
          open && "border-b border-hairline-soft",
        )}
        aria-expanded={open}
      >
        <ChevronRightIcon size={12} className={cn("shrink-0 transition-transform", open && "rotate-90")} />
        {first && <Avatar user={first.author} size={16} />}
        <span className="min-w-0 truncate">
          {thread.resolved ? "Resolved conversation" : thread.outdated ? "Outdated" : "Conversation"}
          {!open && first ? ` · ${first.author.login}: ${first.body.split("\n")[0]}` : ""}
        </span>
        <span className="ml-auto shrink-0 tabular-nums">
          {thread.comments.length} {thread.comments.length === 1 ? "comment" : "comments"}
        </span>
      </button>
      {open && (
        <>
          <div className="flex flex-col divide-y divide-hairline-soft">
            {thread.comments.map((c) => (
              <div key={c.id} className="px-3.5 py-2.5">
                <div className="flex items-center gap-2 type-caption">
                  <Avatar user={c.author} size={18} />
                  <span className="font-medium text-ink">{c.author.login}</span>
                  <span className="text-muted-soft">{relativeTime(c.createdAt)}</span>
                </div>
                <div className="mt-1 pl-[26px] text-ink [&>*:last-child]:mb-0">
                  <Markdown text={c.body} />
                </div>
              </div>
            ))}
          </div>
          <div className="border-t border-hairline-soft bg-surface-soft px-3 py-2">
            {replying ? (
              <>
                <textarea
                  ref={(el) => el?.focus()}
                  value={text}
                  rows={3}
                  placeholder="Reply…"
                  className={cn(FIELD, "resize-none [field-sizing:content] min-h-[64px]")}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) reply();
                    if (e.key === "Escape") setReplying(false);
                  }}
                />
                <div className="mt-2 flex items-center gap-1.5">
                  <span className="type-caption text-muted-soft">⌘↵ to reply</span>
                  <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setReplying(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" disabled={!text.trim() || busy !== null} onClick={reply}>
                    {busy === "reply" && <LoaderIcon size={13} className="animate-spin" />}
                    Reply
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="h-7 flex-1 cursor-text rounded-(--radius-input) border border-input-border bg-surface px-2.5 text-left type-small text-muted-soft hover:border-hairline-strong"
                  onClick={() => setReplying(true)}
                >
                  Reply…
                </button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void run("resolve", () => actions.resolve(thread, !thread.resolved))}
                >
                  {busy === "resolve" ? <LoaderIcon size={13} className="animate-spin" /> : <CheckIcon size={13} />}
                  {thread.resolved ? "Unresolve" : "Resolve"}
                </Button>
              </div>
            )}
            {error && <p className="mt-2 type-caption whitespace-pre-wrap text-error-ink">{error}</p>}
          </div>
        </>
      )}
    </div>
  );
}
