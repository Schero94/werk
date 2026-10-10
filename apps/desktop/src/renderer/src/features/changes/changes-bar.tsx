import type { MessageIntent } from "@rokura/protocol";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronRightIcon,
  FileDiffIcon,
  GitCommitHorizontalIcon,
  LoaderIcon,
  SparklesIcon,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { TAB_ACTION as ACTION, ComposerTab, TAB_ACTION_PRIMARY } from "@/components/composer-tab";
import { cn } from "@/lib/utils";
import { CommitWarning, useCommitFlow } from "./commit-flow";
import type { FileChange } from "./file-changes";
import { type LoadedDiff, totalStats } from "./use-file-diffs";
import type { GitActions } from "./use-git-state";

/**
 * A strip above the composer summing up the thread's file changes; opens the diff view, commits the changed
 * files, and pushes once there are commits to push.
 */
export function ChangesBar({
  changes,
  diffs,
  git,
  running,
  onOpen,
  onAskAgent,
}: {
  changes: FileChange[];
  diffs: Map<string, LoadedDiff>;
  git: GitActions;
  /** The agent is working, so its files may still change. */
  running: boolean;
  onOpen: () => void;
  /** Sends the agent a message, as if the user typed it. */
  onAskAgent: (message: { text: string; intent: MessageIntent }) => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const flow = useCommitFlow(git, onAskAgent, () => setMessage(null));
  const { state, busy } = git;
  const canPush = state !== null && state.unpushed > 0 && state.canPush;
  if (changes.length === 0 && !canPush) return null;
  const { additions, deletions } = totalStats(changes, diffs);
  const canCommit = state !== null && state.uncommitted > 0 && !running;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (message?.trim()) await flow.commit(message.trim());
  };

  return (
    <ComposerTab>
      <div className="flex items-center gap-1.5 py-1 pr-2 pl-4">
        {changes.length > 0 ? (
          <button
            type="button"
            onClick={onOpen}
            className="group flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-1 text-left"
          >
            <FileDiffIcon size={12} className="shrink-0 text-muted-ink" />
            <span className="font-medium">
              {changes.length} {changes.length === 1 ? "file" : "files"} changed
            </span>
            <span className="font-mono text-[11px] text-diff-insert-ink">+{additions}</span>
            <span className="font-mono text-[11px] text-diff-delete-ink">−{deletions}</span>
            <span className="ml-auto inline-flex h-6 items-center gap-1 rounded-md border border-hairline pr-1.5 pl-2 font-medium text-ink transition-colors group-hover:bg-surface-soft">
              Review
              <ChevronRightIcon size={12} />
            </span>
          </button>
        ) : (
          // Everything is committed; all that's left is pushing it.
          <span className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-muted-ink">
            <CheckIcon size={12} className="shrink-0" />
            {state?.unpushed} {state?.unpushed === 1 ? "commit" : "commits"} to push
          </span>
        )}
        {canCommit && message === null && (
          <button
            type="button"
            className={cn(ACTION, TAB_ACTION_PRIMARY)}
            disabled={busy !== null}
            onClick={() => setMessage("")}
          >
            <GitCommitHorizontalIcon size={12} />
            Commit
          </button>
        )}
        {canPush && (
          <button type="button" className={ACTION} disabled={busy !== null} onClick={() => void git.push()}>
            {busy === "push" ? <LoaderIcon size={12} className="animate-spin" /> : <ArrowUpIcon size={12} />}
            Push
            <span className="text-muted-ink">{state.unpushed}</span>
          </button>
        )}
      </div>

      {flow.warning && canCommit ? (
        <CommitWarning flow={flow} busy={busy !== null} className="border-t border-hairline" />
      ) : (
        message !== null &&
        canCommit && (
          <form onSubmit={submit} className="flex items-center gap-1.5 border-t border-hairline py-1.5 pr-1.5 pl-3">
            <input
              // biome-ignore lint/a11y/noAutofocus: opened by clicking Commit, so typing the message comes next
              autoFocus
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setMessage(null)}
              placeholder="Commit message"
              aria-label="Commit message"
              className="min-w-0 flex-1 self-center bg-transparent py-0.5 text-ink outline-none placeholder:text-muted-ink"
            />
            <button type="button" className={ACTION} onClick={() => setMessage(null)}>
              Cancel
            </button>
            <button
              type="button"
              className={ACTION}
              disabled={busy !== null}
              title="Stage the changes and ask the agent to commit them, writing the message itself"
              onClick={() => void flow.agentCommit()}
            >
              {busy === "agent" ? <LoaderIcon size={12} className="animate-spin" /> : <SparklesIcon size={12} />}
              Agent commit {state.uncommitted} {state.uncommitted === 1 ? "file" : "files"}
            </button>
            <button
              type="submit"
              disabled={!message.trim() || busy !== null}
              className={cn(ACTION, "bg-ink text-surface hover:bg-ink/85 hover:text-surface")}
            >
              {busy === "commit" ? <LoaderIcon size={12} className="animate-spin" /> : <CheckIcon size={12} />}
              Commit {state.uncommitted} {state.uncommitted === 1 ? "file" : "files"}
            </button>
          </form>
        )
      )}

      {git.error && (
        <p className="border-t border-hairline px-3 py-1.5 whitespace-pre-wrap text-error-ink">{git.error}</p>
      )}
    </ComposerTab>
  );
}
