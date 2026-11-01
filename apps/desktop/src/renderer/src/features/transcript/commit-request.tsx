import { GitCommitHorizontalIcon } from "lucide-react";
import { useId, useState } from "react";
import { SpinnerIcon } from "@/components/icons";
import type { Item } from "./transcript-reducer";

const linkClass =
  "cursor-pointer rounded-sm type-caption text-muted-ink underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** What became of a commit request, read from the agent's `git commit` and `git push` calls after it. */
export interface CommitOutcome {
  status: "pending" | "committed" | "failed";
  message?: string;
  /** The short hash git printed, e.g. "a3f9c1e". */
  hash?: string;
  pushed?: boolean;
}

/**
 * A commit request in the frame the subagent and error cards use: a header saying where it stands, and an inset panel
 * led by the commit message the agent wrote, with the staged files behind "Show files".
 */
export function CommitRequestCard({
  paths,
  push,
  outcome,
  running,
}: {
  paths: string[];
  push?: boolean;
  outcome?: CommitOutcome;
  /** Whether the thread is still working, so a request without a commit yet is in progress rather than abandoned. */
  running: boolean;
}) {
  const id = useId();
  const [files, setFiles] = useState(false);
  const status = outcome?.status ?? "pending";
  const waiting = status === "pending" && running;
  const [subject, ...rest] = (outcome?.message ?? "").split("\n");
  const body = rest.join("\n").trim();
  const count = `${paths.length} ${paths.length === 1 ? "file" : "files"}`;
  const title =
    status === "committed"
      ? outcome?.pushed
        ? "Committed and pushed"
        : "Committed"
      : status === "failed"
        ? "Commit failed"
        : push
          ? "Commit and push"
          : "Commit changes";

  return (
    <div className="w-[480px] max-w-full overflow-hidden rounded-[16px] rounded-br-[6px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-2">
        <GitCommitHorizontalIcon size={14} className="shrink-0 text-muted-ink" />
        <span className="min-w-0 type-small font-medium text-ink">{title}</span>
        <span className="type-caption text-muted-ink">· {count}</span>
        <span className="ml-auto flex shrink-0 items-center gap-2 type-caption text-muted-soft">
          {outcome?.hash ? (
            <span className="inline-flex h-5 items-center rounded-full border border-hairline-soft bg-surface px-2 font-mono text-[11.5px] text-muted-ink">
              {outcome.hash}
            </span>
          ) : (
            waiting && <SpinnerIcon size={12} />
          )}
        </span>
      </div>

      <div className="mx-2 mb-2 flex flex-col gap-2.5 rounded-[12px] border border-hairline-soft bg-surface px-3 py-2.5">
        {subject ? (
          <div className="flex flex-col gap-1">
            <p className="type-small font-medium wrap-break-word text-ink">{subject}</p>
            {body && <p className="type-small whitespace-pre-wrap text-pretty text-muted-ink">{body}</p>}
          </div>
        ) : waiting ? (
          <p className="type-small text-muted-ink">
            <span className="animate-thinking">Writing the commit message…</span>
          </p>
        ) : (
          <p className="type-small text-muted-ink">
            {status === "failed" ? "The commit didn't go through." : "No commit was made."}
          </p>
        )}

        <ul id={`${id}-files`} hidden={!files} className="flex flex-col gap-0.5">
          {paths.map((path) => {
            const slash = path.lastIndexOf("/");
            return (
              <li key={path} className="min-w-0 truncate font-mono text-[11.5px]" title={path}>
                <span className="text-muted-ink">{path.slice(0, slash + 1)}</span>
                <span className="font-semibold text-ink">{path.slice(slash + 1)}</span>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-expanded={files}
            aria-controls={`${id}-files`}
            onClick={() => setFiles((f) => !f)}
            className={linkClass}
          >
            {files ? "Hide files" : "Show files"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** For each commit request in `items`, by its id, what the agent's calls up to the next user message did with it. */
export function commitOutcomes(items: Item[]): Map<string, CommitOutcome> {
  const outcomes = new Map<string, CommitOutcome>();
  let current: CommitOutcome | null = null;
  for (const item of items) {
    if (item.kind === "user") {
      // A message steered into the turn doesn't end the request it's working on.
      if (item.steered) continue;
      current = item.intent?.kind === "commit" ? { status: "pending" } : null;
      if (current) outcomes.set(item.id, current);
      continue;
    }
    if (!current || item.kind !== "tool" || item.tool !== "run_command") continue;
    const command = commandOf(item.input);
    if (/\bgit\s+commit\b/.test(command)) {
      const message = commitMessage(command);
      if (message) current.message = message;
      if (item.status === "ok") {
        current.status = "committed";
        current.hash = item.output.match(/^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,})\]/m)?.[1] ?? current.hash;
      } else if (item.status === "error" && current.status !== "committed") {
        current.status = "failed";
      }
    }
    if (/\bgit\s+push\b/.test(command) && item.status === "ok") current.pushed = true;
  }
  return outcomes;
}

function commandOf(input: unknown): string {
  const c = input && typeof input === "object" ? (input as { command?: unknown }).command : undefined;
  return typeof c === "string" ? c : "";
}

/** The message a `git commit` command sets: its `-m` parts joined as git joins them, or a heredoc's text. */
export function commitMessage(command: string): string | undefined {
  const heredoc = command.match(/<<-?\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\s*\1\b/);
  if (heredoc) return heredoc[2]!.trim();
  const parts: string[] = [];
  const re = /(?:^|\s)(?:-m|--message)(?:\s+|=)("((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g;
  for (const m of command.matchAll(re)) {
    const text = m[2] !== undefined ? m[2].replace(/\\(["\\$`])/g, "$1") : (m[3] ?? m[4] ?? "");
    parts.push(text.trim());
  }
  return parts.length ? parts.join("\n\n") : undefined;
}
