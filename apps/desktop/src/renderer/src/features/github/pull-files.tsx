import type { PullReviewInput } from "@shared/inputs";
import type { PullDetail, PullFile, PullThread } from "@shared/types";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  LoaderIcon,
  MessageSquareIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  buildTree,
  ChangedFiles,
  CopyButton,
  type DiffNote,
  DiffStat,
  DiffViewer,
  type Draft,
  type FileChange,
  FilePath,
  type FileStatus,
  type ReviewComment,
  treeOrder,
  ViewedToggle,
} from "@/features/changes";
import { ipcErrorMessage } from "@/lib/ipc-error";
import { cn } from "@/lib/utils";
import { FIELD } from "./parts";
import { type ThreadActions, ThreadCard } from "./thread-card";
import type { LoadedPullDiff } from "./use-github";

// As on the Code Review page: the toolbar includes the gap above the first card, so a stuck file header keeps it.
const TOOLBAR = "h-16 pb-4";
const BELOW_TOOLBAR = "top-16";
/** Above this many files, files start folded, as GitHub does with large pull requests. */
const OPEN_LIMIT = 25;

export const fileAnchor = (path: string) => `pr-file-${path.replace(/[^\w-]/g, "_")}`;

const asChange = (f: PullFile): FileChange => ({
  path: f.path,
  written: false,
  hunks: [],
  additions: f.additions,
  deletions: f.deletions,
});

const statusOf = (f: PullFile): FileStatus =>
  f.status === "added" ? "new" : f.status === "removed" ? "deleted" : "modified";

export type ReviewEvent = PullReviewInput["event"];

export function PullFiles({
  pull,
  diffs,
  want,
  pending,
  onPending,
  threadActions,
  onToggleViewed,
  onSubmitReview,
  treeSlot,
}: {
  pull: PullDetail;
  /** Where the file tree goes, in the app's sidebar; no tree without one. */
  treeSlot: HTMLElement | null;
  diffs: Map<string, LoadedPullDiff>;
  want: (file: PullFile) => void;
  /** Comments on lines that go out together when the review is submitted. */
  pending: ReviewComment[];
  onPending: (comments: ReviewComment[]) => void;
  threadActions: ThreadActions;
  onToggleViewed: (file: PullFile) => void;
  onSubmitReview: (event: ReviewEvent, body: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<(Draft & { path: string }) | null>(null);
  const tree = useMemo(() => buildTree(pull.files.map(asChange)), [pull.files]);
  const ordered = useMemo(() => {
    const byPath = new Map(pull.files.map((f) => [f.path, f]));
    return treeOrder(tree).map((c) => byPath.get(c.path)!);
  }, [tree, pull.files]);
  const viewed = useMemo(() => new Set(pull.files.filter((f) => f.viewed).map((f) => f.path)), [pull.files]);
  const statuses = useMemo(() => new Map(pull.files.map((f) => [f.path, statusOf(f)])), [pull.files]);
  const threadsByPath = useMemo(() => {
    const map = new Map<string, PullThread[]>();
    for (const t of pull.threads) map.set(t.path, [...(map.get(t.path) ?? []), t]);
    return map;
  }, [pull.threads]);

  const [folds, setFolds] = useState<Map<string, boolean>>(() => new Map());
  const startOpen = pull.files.length <= OPEN_LIMIT;
  const isOpen = (f: PullFile) => (folds.has(f.path) ? !folds.get(f.path) : startOpen && !f.viewed);
  const toggleOpen = (f: PullFile) => setFolds((prev) => new Map(prev).set(f.path, isOpen(f)));
  const viewedCount = viewed.size;
  const allCollapsed = pull.files.every((f) => !isOpen(f));
  const toggleViewed = (f: PullFile) => {
    setFolds((prev) => {
      const next = new Map(prev);
      next.delete(f.path);
      // Marked viewed folds the file; unmarking opens it again even in a large pull request.
      if (f.viewed) next.set(f.path, false);
      return next;
    });
    onToggleViewed(f);
  };

  return (
    <div className="text-[14px] text-ink">
      <div className={cn(TOOLBAR, "sticky top-0 z-30 flex min-w-0 items-center gap-3 bg-surface-soft px-6")}>
        <span className="shrink-0 font-semibold whitespace-nowrap">Files changed</span>
        <span className="shrink-0 rounded-full bg-surface-card px-1.5 text-[12px] font-medium">
          {pull.files.length}
        </span>
        <span className="shrink-0 font-mono text-[12px] whitespace-nowrap">
          <span className="text-diff-insert-ink">+{pull.additions}</span>{" "}
          <span className="text-diff-delete-ink">−{pull.deletions}</span>
        </span>
        {pull.files.length > 0 && (
          <span
            className="ml-auto flex min-w-0 items-center gap-2 text-[12px] whitespace-nowrap text-muted-ink"
            title={`${viewedCount} of ${pull.files.length} files viewed`}
          >
            <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-strong">
              <span
                className="block h-full rounded-full bg-accent-3 transition-[width] duration-300"
                style={{ width: `${(viewedCount / pull.files.length) * 100}%` }}
              />
            </span>
            <span className="truncate">
              {viewedCount} / {pull.files.length} viewed
            </span>
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn("text-muted-ink", pull.files.length === 0 && "ml-auto")}
          disabled={pull.files.length === 0}
          title={allCollapsed ? "Expand all files" : "Collapse all files"}
          aria-label={allCollapsed ? "Expand all files" : "Collapse all files"}
          onClick={() => setFolds(new Map(pull.files.map((f) => [f.path, !allCollapsed])))}
        >
          {allCollapsed ? <ChevronsUpDownIcon size={14} /> : <ChevronsDownUpIcon size={14} />}
        </Button>
        <ReviewMenu pull={pull} count={pending.length} onSubmit={onSubmitReview} />
      </div>

      <div className="px-6 pb-6">
        {treeSlot &&
          pull.files.length > 0 &&
          createPortal(
            <ChangedFiles
              count={pull.files.length}
              nodes={tree}
              comments={pending}
              viewed={viewed}
              statuses={statuses}
              onSelect={(path) => {
                const file = pull.files.find((f) => f.path === path);
                if (file && !isOpen(file)) toggleOpen(file);
                requestAnimationFrame(() =>
                  document.getElementById(fileAnchor(path))?.scrollIntoView({ block: "start" }),
                );
              }}
            />,
            treeSlot,
          )}
        <div className="flex min-w-0 flex-col gap-4">
          {ordered.map((file) => (
            <FileCard
              key={file.path}
              file={file}
              open={isOpen(file)}
              diff={diffs.get(file.path)}
              want={want}
              threads={threadsByPath.get(file.path)}
              threadActions={threadActions}
              pending={pending}
              draft={draft?.path === file.path ? draft : null}
              onToggleOpen={() => toggleOpen(file)}
              onToggleViewed={() => toggleViewed(file)}
              onStartDraft={(d) => setDraft({ ...d, path: file.path })}
              onCancelDraft={() => setDraft(null)}
              onAddComment={(text) => {
                if (!draft) return;
                onPending([...pending, { id: crypto.randomUUID(), text, ...draft }]);
                setDraft(null);
              }}
              onDeleteComment={(id) => onPending(pending.filter((c) => c.id !== id))}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

const NO_THREADS: PullThread[] = [];

function FileCard({
  file,
  open,
  diff,
  want,
  threads = NO_THREADS,
  threadActions,
  pending,
  draft,
  onToggleOpen,
  onToggleViewed,
  onStartDraft,
  onCancelDraft,
  onAddComment,
  onDeleteComment,
}: {
  file: PullFile;
  open: boolean;
  diff: LoadedPullDiff | undefined;
  want: (file: PullFile) => void;
  threads?: PullThread[];
  threadActions: ThreadActions;
  pending: ReviewComment[];
  draft: Draft | null;
  onToggleOpen: () => void;
  onToggleViewed: () => void;
  onStartDraft: (draft: Draft) => void;
  onCancelDraft: () => void;
  onAddComment: (text: string) => void;
  onDeleteComment: (id: string) => void;
}) {
  const section = useRef<HTMLElement>(null);
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) want(file);
  }, [open, want, file]);

  // Kept stable between renders, so the diff's comment cards (and a half-written draft) aren't rebuilt.
  const comments = useMemo(() => pending.filter((c) => c.path === file.path), [pending, file.path]);
  const notes = useMemo<DiffNote[]>(
    () =>
      threads
        .filter((t) => t.line !== null)
        .map((t) => ({
          key: t.id,
          side: t.side,
          line: t.line!,
          node: <ThreadCard thread={t} actions={threadActions} />,
        })),
    [threads, threadActions],
  );
  const outdated = threads.filter((t) => t.line === null);
  const unresolved = threads.filter((t) => !t.resolved).length;

  const keepInView = (fold: () => void) => {
    const stuck =
      open &&
      section.current &&
      header.current &&
      section.current.getBoundingClientRect().top < header.current.getBoundingClientRect().top - 1;
    fold();
    if (stuck) requestAnimationFrame(() => section.current?.scrollIntoView({ block: "start" }));
  };

  const badge =
    file.status === "added"
      ? { label: "New", className: "bg-diff-insert-line text-diff-insert-ink" }
      : file.status === "removed"
        ? { label: "Deleted", className: "bg-diff-delete-line text-diff-delete-ink" }
        : file.status === "renamed"
          ? { label: "Renamed", className: "bg-surface-card text-muted-ink" }
          : null;

  return (
    <section
      ref={section}
      id={fileAnchor(file.path)}
      className="scroll-mt-16 rounded-(--radius-card) border border-hairline bg-code-bg"
    >
      <header
        ref={header}
        className={cn("sticky z-20 -mx-px -mt-px bg-surface-soft", BELOW_TOOLBAR, !open && "-mb-px")}
      >
        <div
          className={cn(
            "group/header flex h-11 items-center gap-2 rounded-t-(--radius-card) border border-hairline bg-surface px-2",
            !open && "rounded-b-(--radius-card)",
          )}
        >
          <button
            type="button"
            className="shrink-0 cursor-pointer rounded p-1 text-muted-ink hover:bg-surface-card hover:text-ink"
            onClick={() => keepInView(onToggleOpen)}
            title={open ? "Collapse file" : "Expand file"}
            aria-expanded={open}
          >
            {open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
          </button>
          <span className={cn("flex min-w-0 items-center gap-2 transition-opacity", file.viewed && "opacity-60")}>
            {file.previousPath && (
              <>
                <span
                  className="min-w-0 shrink truncate font-mono text-[12px] text-muted-ink"
                  title={file.previousPath}
                >
                  {file.previousPath}
                </span>
                <span className="shrink-0 text-muted-soft">→</span>
              </>
            )}
            <FilePath path={file.path} />
          </span>
          <CopyButton text={file.path} label="Copy file path" />
          {badge && (
            <span className={cn("shrink-0 rounded-(--radius-pill) px-2 py-0.5 type-badge", badge.className)}>
              {badge.label}
            </span>
          )}
          {unresolved > 0 && (
            <span
              className="inline-flex shrink-0 items-center gap-1 type-caption text-muted-ink"
              title={`${unresolved} unresolved ${unresolved === 1 ? "conversation" : "conversations"}`}
            >
              <MessageSquareIcon size={12} />
              {unresolved}
            </span>
          )}
          <span className={cn("ml-auto shrink-0 pl-2 transition-opacity", file.viewed && "opacity-50")}>
            <DiffStat additions={file.additions} deletions={file.deletions} compact />
          </span>
          <ViewedToggle
            viewed={file.viewed}
            onToggle={() => (file.viewed ? onToggleViewed() : keepInView(onToggleViewed))}
          />
        </div>
      </header>
      {open && (
        <div className="overflow-hidden rounded-b-(--radius-card)">
          {outdated.length > 0 && (
            <div className="flex flex-col gap-2 border-b border-hairline-soft bg-surface-soft p-3">
              {outdated.map((t) => (
                <ThreadCard key={t.id} thread={t} actions={threadActions} />
              ))}
            </div>
          )}
          {file.binary ? (
            <p className="px-4 py-6 text-center type-small text-muted-ink">Binary or very large file not shown.</p>
          ) : diff === undefined ? (
            <p className="flex items-center justify-center gap-2 px-4 py-6 type-small text-muted-ink">
              <LoaderIcon size={13} className="animate-spin" />
              Loading diff…
            </p>
          ) : "error" in diff ? (
            <p className="px-4 py-6 text-center type-small text-error-ink">{diff.error}</p>
          ) : diff.original === diff.modified ? (
            <p className="px-4 py-6 text-center type-small text-muted-ink">
              {file.previousPath ? "Renamed without changes." : "No changes to show."}
            </p>
          ) : (
            <DiffViewer
              path={file.path}
              original={diff.original}
              modified={diff.modified}
              comments={comments}
              draft={draft}
              reviewing={pending.length > 0}
              notes={notes}
              onStartDraft={onStartDraft}
              onCancelDraft={onCancelDraft}
              onAddComment={onAddComment}
              onDeleteComment={onDeleteComment}
            />
          )}
        </div>
      )}
    </section>
  );
}

const POPOVER =
  "absolute top-full right-0 z-50 mt-1 w-[440px] overflow-hidden rounded-(--radius-card) border border-hairline bg-surface shadow-(--shadow-md)";

const VERDICTS: { event: ReviewEvent; label: string; detail: string }[] = [
  { event: "COMMENT", label: "Comment", detail: "Submit general feedback without explicit approval." },
  { event: "APPROVE", label: "Approve", detail: "Submit feedback and approve merging these changes." },
  {
    event: "REQUEST_CHANGES",
    label: "Request changes",
    detail: "Submit feedback that must be addressed before merging.",
  },
];

/** GitHub's "Finish your review": a summary, a verdict, and the pending line comments, all sent as one review. */
function ReviewMenu({
  pull,
  count,
  onSubmit,
}: {
  pull: PullDetail;
  count: number;
  onSubmit: (event: ReviewEvent, body: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [event, setEvent] = useState<ReviewEvent>("COMMENT");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // GitHub doesn't let you approve or block your own pull request.
  const own = pull.author.login === pull.viewer;
  const needsText = (event === "COMMENT" || event === "REQUEST_CHANGES") && count === 0 && !body.trim();
  const submit = async () => {
    if (needsText || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(event, body.trim());
      setBody("");
      setEvent("COMMENT");
      setOpen(false);
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <Button size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Review changes
        {count > 0 && <span className="rounded-full bg-primary-foreground/20 px-1.5 text-[11px]">{count}</span>}
        <ChevronDownIcon size={14} />
      </Button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className={POPOVER}>
            <div className="border-b border-hairline px-3 py-2 type-body-strong text-ink">Finish your review</div>
            <div className="p-3">
              <textarea
                ref={(el) => el?.focus()}
                value={body}
                rows={5}
                placeholder="Leave a comment"
                className={cn(FIELD, "resize-y")}
                onChange={(e) => setBody(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setOpen(false);
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
                }}
              />
              <fieldset className="mt-3 flex flex-col gap-2">
                {VERDICTS.map((v) => {
                  const disabled = own && v.event !== "COMMENT";
                  return (
                    <label
                      key={v.event}
                      className={cn("flex cursor-pointer gap-2.5", disabled && "cursor-not-allowed opacity-50")}
                      title={disabled ? "You can't approve or request changes on your own pull request." : undefined}
                    >
                      <input
                        type="radio"
                        name="verdict"
                        className="mt-1 accent-(--color-ink)"
                        checked={event === v.event}
                        disabled={disabled}
                        onChange={() => setEvent(v.event)}
                      />
                      <span className="flex flex-col">
                        <span className="type-small font-medium text-ink">{v.label}</span>
                        <span className="type-caption text-muted-ink">{v.detail}</span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              <p className="mt-3 type-caption text-muted-ink">
                {count === 0
                  ? "No pending comments. Click the + beside a line to add one."
                  : `${count} pending ${count === 1 ? "comment" : "comments"} will be posted with the review.`}
              </p>
              {error && <p className="mt-2 type-caption whitespace-pre-wrap text-error-ink">{error}</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-hairline px-3 py-2">
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={needsText || busy} onClick={() => void submit()}>
                {busy && <LoaderIcon size={13} className="animate-spin" />}
                Submit review
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
