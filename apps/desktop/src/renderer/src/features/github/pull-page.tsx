import type { PullDetail, PullFile, PullThread } from "@shared/types";
import {
  CheckIcon,
  CircleDotIcon,
  CircleIcon,
  CircleXIcon,
  ExternalLinkIcon,
  GitMergeIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  LoaderIcon,
  MessageSquareIcon,
  RefreshCwIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import type { ReviewComment } from "@/features/changes";
import { ipcErrorMessage } from "@/lib/ipc-error";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { Avatar, CARD, FIELD } from "./parts";
import { PullFiles, type ReviewEvent } from "./pull-files";
import type { ThreadActions } from "./thread-card";
import { type PullRef, usePull, usePullDiffs } from "./use-github";

type Tab = "conversation" | "files";
const TAB_KEY = "rokura.githubTab";
const PENDING_KEY = "rokura.githubPending";

/** Line comments not yet submitted, kept per pull request across restarts, like GitHub's pending review. */
function usePendingReview(ref: PullRef | null) {
  const key = ref ? `${ref.repo}#${ref.number}` : "";
  const read = useCallback((): ReviewComment[] => {
    try {
      const all = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "{}") as Record<string, ReviewComment[]>;
      return all[key] ?? [];
    } catch {
      return [];
    }
  }, [key]);
  const [pending, setPendingState] = useState<ReviewComment[]>(read);
  useEffect(() => setPendingState(read()), [read]);
  const setPending = (comments: ReviewComment[]) => {
    setPendingState(comments);
    let all: Record<string, ReviewComment[]> = {};
    try {
      all = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "{}");
    } catch {}
    if (comments.length) all[key] = comments;
    else delete all[key];
    localStorage.setItem(PENDING_KEY, JSON.stringify(all));
  };
  return [pending, setPending] as const;
}

/** One pull request, to read and review as on GitHub: its conversation, and its files with comments on lines. */
export function PullPage({ pullRef }: { pullRef: PullRef | null }) {
  const { detail, setDetail, error, loading, reload } = usePull(pullRef);
  const { diffs, want } = usePullDiffs(detail);
  const [tab, setTabState] = useState<Tab>(() => (localStorage.getItem(TAB_KEY) as Tab | null) ?? "files");
  const setTab = (t: Tab) => {
    localStorage.setItem(TAB_KEY, t);
    setTabState(t);
  };
  const [pending, setPending] = usePendingReview(pullRef);
  const [actionError, setActionError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another pull request starts fresh, at the top
  useEffect(() => {
    setActionError(null);
    top.current?.closest("main")?.scrollTo(0, 0);
  }, [pullRef?.repo, pullRef?.number]);

  const repo = pullRef?.repo;
  const number = pullRef?.number;
  // Kept stable, so the thread cards in the diffs aren't rebuilt (losing a half-typed reply) on every render.
  const threadActions = useMemo<ThreadActions>(
    () => ({
      async reply(thread: PullThread, body: string) {
        if (!repo || !number) return;
        await window.rokura.githubReply(repo, number, thread.comments[0]!.id, body);
        await reload();
      },
      async resolve(thread: PullThread, resolved: boolean) {
        await window.rokura.githubResolve(thread.id, resolved);
        await reload();
      },
    }),
    [repo, number, reload],
  );

  if (!pullRef) {
    return (
      <Centered ref={top}>
        <GitPullRequestIcon size={28} strokeWidth={1.5} className="text-muted-soft" />
        <span className="type-body font-medium text-ink">Pick a pull request</span>
        <span className="max-w-sm type-small text-muted-ink">
          Pull requests you opened, are assigned or are asked to review, in the chosen project's GitHub repositories,
          are listed on the left.
        </span>
      </Centered>
    );
  }
  if (!detail) {
    return (
      <Centered ref={top}>
        {error ? (
          <>
            <span className="type-body font-medium text-ink">
              Couldn't load {pullRef.repo}#{pullRef.number}
            </span>
            <span className="max-w-md type-small whitespace-pre-wrap text-error-ink">{error}</span>
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              Try again
            </Button>
          </>
        ) : (
          <span className="flex items-center gap-2 type-small text-muted-ink">
            <LoaderIcon size={14} className="animate-spin" />
            Loading {pullRef.repo}#{pullRef.number}…
          </span>
        )}
      </Centered>
    );
  }

  const toggleViewed = async (file: PullFile) => {
    const viewed = !file.viewed;
    const flip = (d: PullDetail, to: boolean): PullDetail => ({
      ...d,
      files: d.files.map((f) => (f.path === file.path ? { ...f, viewed: to } : f)),
    });
    setDetail((d) => (d ? flip(d, viewed) : d));
    try {
      await window.rokura.githubViewed(detail.nodeId, file.path, viewed);
    } catch (err) {
      setDetail((d) => (d ? flip(d, !viewed) : d));
      setActionError(ipcErrorMessage(err));
    }
  };

  const submitReview = async (event: ReviewEvent, body: string) => {
    await window.rokura.githubReview(detail.repo, detail.number, {
      event,
      body,
      commitId: detail.headSha,
      comments: pending.map((c) => ({
        path: c.path,
        side: c.side,
        startLine: c.startLine,
        endLine: c.endLine,
        body: c.text,
      })),
    });
    setPending([]);
    await reload();
  };

  const conversationCount = detail.events.length + (detail.body.trim() ? 1 : 0);
  return (
    <div ref={top} className="min-h-full">
      <PullHeader pull={detail} loading={loading} onReload={() => void reload()} />
      <nav className="flex gap-1 border-b border-hairline-soft px-6">
        <TabButton active={tab === "conversation"} onClick={() => setTab("conversation")}>
          <MessageSquareIcon size={14} />
          Conversation
          <Count>{conversationCount}</Count>
        </TabButton>
        <TabButton active={tab === "files"} onClick={() => setTab("files")}>
          Files changed
          <Count>{detail.files.length}</Count>
        </TabButton>
      </nav>
      {(actionError || error) && (
        <p className="mx-6 mt-3 rounded-(--radius-control) border border-error-ink/25 bg-error-soft px-3 py-2 type-small whitespace-pre-wrap text-error-ink">
          {actionError ?? error}
        </p>
      )}
      <div className="pt-4">
        {tab === "files" ? (
          <PullFiles
            pull={detail}
            diffs={diffs}
            want={want}
            pending={pending}
            onPending={setPending}
            threadActions={threadActions}
            onToggleViewed={(f) => void toggleViewed(f)}
            onSubmitReview={submitReview}
          />
        ) : (
          <Conversation pull={detail} onCommented={reload} onShowFiles={() => setTab("files")} />
        )}
      </div>
    </div>
  );
}

function Centered({ children, ref }: { children: ReactNode; ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className="flex min-h-full flex-col items-center justify-center gap-2 p-8 text-center">
      {children}
    </div>
  );
}

function Count({ children }: { children: ReactNode }) {
  return <span className="rounded-full bg-surface-card px-1.5 text-[11px] font-medium text-muted-ink">{children}</span>;
}

function TabButton({ active, children, onClick }: { active: boolean; children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "-mb-px flex h-10 cursor-pointer items-center gap-1.5 border-b-2 border-transparent px-2.5 type-small font-medium text-muted-ink hover:text-ink [&_svg]:text-muted-soft",
        active && "border-ink text-ink",
      )}
    >
      {children}
    </button>
  );
}

function StateBadge({ pull }: { pull: PullDetail }) {
  const { label, Icon, className } =
    pull.state === "merged"
      ? { label: "Merged", Icon: GitMergeIcon, className: "bg-accent-3 text-on-accent-3" }
      : pull.state === "closed"
        ? { label: "Closed", Icon: GitPullRequestIcon, className: "bg-error-soft text-error-ink" }
        : pull.draft
          ? { label: "Draft", Icon: GitPullRequestDraftIcon, className: "bg-surface-card text-muted-ink" }
          : { label: "Open", Icon: GitPullRequestIcon, className: "bg-success-soft text-success-ink" };
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-(--radius-pill) px-2 type-caption font-medium",
        className,
      )}
    >
      <Icon size={13} />
      {label}
    </span>
  );
}

function Branch({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-(--radius-xs) bg-surface-card px-1.5 py-0.5 font-mono text-[12px] text-body-strong">
      {children}
    </code>
  );
}

function PullHeader({ pull, loading, onReload }: { pull: PullDetail; loading: boolean; onReload: () => void }) {
  return (
    <header className="px-6 pt-6 pb-4">
      <div className="flex items-start gap-3">
        <h1 className="min-w-0 flex-1 type-h3 text-pretty text-ink">
          {pull.title} <span className="font-normal text-muted-soft">#{pull.number}</span>
        </h1>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onReload}
          disabled={loading}
          title="Refresh"
          aria-label="Refresh"
        >
          <RefreshCwIcon size={14} className={cn(loading && "animate-spin")} />
        </Button>
        <a
          href={pull.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-(--radius-control) border border-border px-2.5 text-[0.8rem] font-medium text-ink hover:bg-muted"
        >
          <ExternalLinkIcon size={13} />
          Open on GitHub
        </a>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 type-small text-muted-ink">
        <StateBadge pull={pull} />
        <Avatar user={pull.author} size={18} />
        <span>
          <span className="font-medium text-ink">{pull.author.login}</span> wants to merge into{" "}
          <Branch>{pull.baseRef}</Branch> from <Branch>{pull.headRef}</Branch>
        </span>
        <span className="text-muted-soft">· {pull.repo}</span>
      </div>
    </header>
  );
}

const REVIEW_STATES: Record<string, { label: string; icon: ReactNode }> = {
  APPROVED: { label: "approved these changes", icon: <CheckIcon size={14} className="text-success-ink" /> },
  CHANGES_REQUESTED: { label: "requested changes", icon: <CircleXIcon size={14} className="text-error-ink" /> },
  COMMENTED: { label: "reviewed", icon: <MessageSquareIcon size={14} className="text-muted-ink" /> },
  DISMISSED: { label: "had a review dismissed", icon: <CircleIcon size={14} className="text-muted-soft" /> },
};

function Conversation({
  pull,
  onCommented,
  onShowFiles,
}: {
  pull: PullDetail;
  onCommented: () => Promise<void>;
  onShowFiles: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unresolved = pull.threads.filter((t) => !t.resolved).length;
  const comment = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await window.rokura.githubComment(pull.repo, pull.number, text.trim());
      setText("");
      await onCommented();
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex gap-8 px-6 pb-10">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <EventCard user={pull.author} when={pull.createdAt} verb="opened this pull request">
          {pull.body.trim() ? (
            <Markdown text={pull.body} />
          ) : (
            <p className="text-muted-soft italic">No description provided.</p>
          )}
        </EventCard>
        {pull.events.map((e, i) => {
          const review = e.kind === "review" ? REVIEW_STATES[e.state ?? ""] : undefined;
          if (review && !e.body.trim()) {
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: events have no ids and keep their order
              <div key={i} className="flex items-center gap-2 pl-3 type-small text-muted-ink">
                {review.icon}
                <Avatar user={e.author} size={18} />
                <span className="font-medium text-ink">{e.author.login}</span> {review.label}
                <span className="text-muted-soft">{relativeTime(e.createdAt)}</span>
              </div>
            );
          }
          return (
            <EventCard
              // biome-ignore lint/suspicious/noArrayIndexKey: events have no ids and keep their order
              key={i}
              user={e.author}
              when={e.createdAt}
              verb={review?.label ?? "commented"}
              icon={review?.icon}
            >
              <Markdown text={e.body} />
            </EventCard>
          );
        })}
        {pull.threads.length > 0 && (
          <button
            type="button"
            onClick={onShowFiles}
            className="flex cursor-pointer items-center gap-2 rounded-(--radius-card) border border-dashed border-hairline px-4 py-3 text-left type-small text-muted-ink hover:bg-surface"
          >
            <MessageSquareIcon size={14} />
            {pull.threads.length} {pull.threads.length === 1 ? "conversation" : "conversations"} on the code
            {unresolved > 0 && <span className="text-ink">· {unresolved} unresolved</span>}
            <span className="ml-auto text-ink">View in Files changed →</span>
          </button>
        )}
        <div className={cn("p-3", CARD)}>
          <textarea
            value={text}
            rows={4}
            placeholder="Add a comment"
            className={cn(FIELD, "resize-y")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void comment();
            }}
          />
          {error && <p className="mt-2 type-caption whitespace-pre-wrap text-error-ink">{error}</p>}
          <div className="mt-2 flex items-center justify-end gap-2">
            <span className="mr-auto type-caption text-muted-soft">Markdown supported · ⌘↵ to comment</span>
            <Button size="sm" disabled={!text.trim() || busy} onClick={() => void comment()}>
              {busy && <LoaderIcon size={13} className="animate-spin" />}
              Comment
            </Button>
          </div>
        </div>
      </div>

      <aside className="flex w-56 shrink-0 flex-col gap-5 type-small">
        <SideSection title="Reviewers">
          {pull.reviewers.length === 0 ? (
            <span className="text-muted-soft">No reviewers</span>
          ) : (
            pull.reviewers.map((r) => (
              <span key={r.user.login} className="flex items-center gap-2">
                <Avatar user={r.user} size={18} />
                <span className="min-w-0 flex-1 truncate text-ink">{r.user.login}</span>
                {r.state ? (
                  <span title={REVIEW_STATES[r.state]?.label ?? r.state}>{REVIEW_STATES[r.state]?.icon}</span>
                ) : (
                  <span title="Awaiting review">
                    <CircleDotIcon size={14} className="text-warning-ink" />
                  </span>
                )}
              </span>
            ))
          )}
        </SideSection>
        <SideSection title="Checks">
          <Status
            tone={
              pull.checks === "SUCCESS"
                ? "good"
                : pull.checks === "FAILURE" || pull.checks === "ERROR"
                  ? "bad"
                  : pull.checks
                    ? "wait"
                    : "none"
            }
          >
            {pull.checks === "SUCCESS"
              ? "All checks passed"
              : pull.checks === "FAILURE" || pull.checks === "ERROR"
                ? "Some checks failed"
                : pull.checks
                  ? "Checks running"
                  : "No checks"}
          </Status>
        </SideSection>
        <SideSection title="Merging">
          <Status tone={pull.mergeable === "MERGEABLE" ? "good" : pull.mergeable === "CONFLICTING" ? "bad" : "wait"}>
            {pull.mergeable === "MERGEABLE"
              ? "No conflicts with the base branch"
              : pull.mergeable === "CONFLICTING"
                ? "Has conflicts to resolve"
                : "Checking for conflicts"}
          </Status>
          <Status
            tone={
              pull.reviewDecision === "APPROVED" ? "good" : pull.reviewDecision === "CHANGES_REQUESTED" ? "bad" : "wait"
            }
          >
            {pull.reviewDecision === "APPROVED"
              ? "Approved"
              : pull.reviewDecision === "CHANGES_REQUESTED"
                ? "Changes requested"
                : pull.reviewDecision === "REVIEW_REQUIRED"
                  ? "Review required"
                  : "No review required"}
          </Status>
        </SideSection>
      </aside>
    </div>
  );
}

function SideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b border-hairline-soft pb-4 last:border-0">
      <h3 className="type-caption font-medium text-muted-soft">{title}</h3>
      {children}
    </section>
  );
}

function Status({ tone, children }: { tone: "good" | "bad" | "wait" | "none"; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2 text-body-strong">
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          tone === "good" && "bg-success-ink",
          tone === "bad" && "bg-error-ink",
          tone === "wait" && "bg-warning-ink",
          tone === "none" && "bg-surface-strong",
        )}
      />
      {children}
    </span>
  );
}

function EventCard({
  user,
  when,
  verb,
  icon,
  children,
}: {
  user: PullDetail["author"];
  when: number;
  verb: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className={cn("overflow-hidden", CARD)}>
      <div className="flex items-center gap-2 border-b border-hairline-soft bg-surface-soft px-4 py-2 type-small text-muted-ink">
        <Avatar user={user} size={20} />
        <span className="font-medium text-ink">{user.login}</span>
        {verb}
        {icon}
        <span className="ml-auto text-muted-soft">{relativeTime(when)}</span>
      </div>
      <div className="px-4 py-3 text-[14px] text-ink [&>*:last-child]:mb-0">{children}</div>
    </article>
  );
}
