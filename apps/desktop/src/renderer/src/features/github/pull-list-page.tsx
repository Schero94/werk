import type { PullSummary } from "@shared/types";
import {
  CheckIcon,
  CircleXIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  LoaderIcon,
  RefreshCwIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { Avatar, CARD, Count, TabButton } from "./parts";
import type { Github, PullRef, RoleFilter } from "./use-github";

const FILTERS: { id: RoleFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "reviewer", label: "Review requested" },
  { id: "assignee", label: "Assigned" },
  { id: "author", label: "Created" },
];

const ROLE_TITLES: { id: Exclude<RoleFilter, "all">; label: string }[] = [
  { id: "reviewer", label: "Review requested" },
  { id: "assignee", label: "Assigned to you" },
  { id: "author", label: "Created by you" },
];

/** The GitHub section's home: every open pull request that involves the user in the chosen project's repositories. */
export function PullListPage({ github, onOpen }: { github: Github; onOpen: (ref: PullRef) => void }) {
  const { project, list, loading, filter } = github;
  const pulls = list?.pulls ?? [];
  const count = (role: RoleFilter) =>
    role === "all" ? pulls.length : pulls.filter((p) => p.roles.includes(role)).length;
  // With every pull request shown, each sits once, in the first group it belongs to.
  const groups =
    filter === "all"
      ? ROLE_TITLES.map((g, i) => ({
          ...g,
          pulls: pulls.filter(
            (p) => p.roles.includes(g.id) && !ROLE_TITLES.slice(0, i).some((before) => p.roles.includes(before.id)),
          ),
        })).filter((g) => g.pulls.length > 0)
      : [{ id: filter, label: null, pulls: pulls.filter((p) => p.roles.includes(filter)) }];
  const showRepo = (list?.repos.length ?? 0) > 1;

  return (
    <div className="min-h-full">
      <header className="flex items-start gap-3 px-6 pt-6 pb-4">
        <div className="min-w-0 flex-1">
          <h1 className="type-h3 text-ink">Pull requests</h1>
          <p className="mt-1 truncate type-small text-muted-ink">
            {project
              ? list?.repos.length
                ? `Open pull requests involving you in ${list.repos.join(", ")}`
                : `Open pull requests involving you in ${project.name}`
              : "Add a project to see its pull requests."}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => void github.reload()}
          disabled={loading || !project}
          title="Refresh"
          aria-label="Refresh pull requests"
        >
          <RefreshCwIcon size={14} className={cn(loading && "animate-spin")} />
        </Button>
      </header>

      <nav className="flex gap-1 border-b border-hairline-soft px-6">
        {FILTERS.map((f) => (
          <TabButton key={f.id} active={filter === f.id} onClick={() => github.setFilter(f.id)}>
            {f.label}
            {list && !list.error && <Count>{count(f.id)}</Count>}
          </TabButton>
        ))}
      </nav>

      <div className="flex flex-col gap-6 px-6 pt-4 pb-10">
        {!project ? null : !list ? (
          <Hint>
            <LoaderIcon size={14} className="animate-spin" /> Loading pull requests…
          </Hint>
        ) : list.error ? (
          <p className="rounded-(--radius-control) border border-error-ink/25 bg-error-soft px-3 py-2 type-small whitespace-pre-wrap text-error-ink">
            {list.error}
          </p>
        ) : list.repos.length === 0 ? (
          <Hint>None of {project.name}'s folders has a GitHub remote.</Hint>
        ) : groups.every((g) => g.pulls.length === 0) ? (
          <Hint>
            {filter === "all"
              ? "No open pull requests involve you here."
              : `No open pull requests in “${FILTERS.find((f) => f.id === filter)!.label}”.`}
          </Hint>
        ) : (
          groups.map((g) => (
            <section key={g.id}>
              {g.label && (
                <h2 className="mb-2 flex items-center gap-1.5 type-small font-medium text-body-strong">
                  {g.label}
                  <Count>{g.pulls.length}</Count>
                </h2>
              )}
              <ul className={cn(CARD, "divide-y divide-hairline-soft overflow-hidden")}>
                {g.pulls.map((p) => (
                  <li key={`${p.repo}#${p.number}`}>
                    <PullRow pull={p} showRepo={showRepo} onClick={() => onOpen({ repo: p.repo, number: p.number })} />
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="flex items-center gap-2 py-6 type-small text-muted-ink">{children}</p>;
}

function PullRow({ pull, showRepo, onClick }: { pull: PullSummary; showRepo: boolean; onClick: () => void }) {
  const Icon = pull.draft ? GitPullRequestDraftIcon : GitPullRequestIcon;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition-[background-color] duration-(--duration-fast) hover:bg-surface-soft focus-visible:bg-surface-soft focus-visible:outline-none"
    >
      <Icon
        size={16}
        className={cn("mt-0.5 shrink-0", pull.draft ? "text-muted-soft" : "text-success-ink")}
        aria-label={pull.draft ? "Draft" : "Open"}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate type-body font-medium text-ink">{pull.title}</span>
          {pull.draft && <Tag className="bg-surface-card text-muted-ink">Draft</Tag>}
          <ReviewTag decision={pull.reviewDecision} />
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 type-caption text-muted-ink">
          <span className="tabular-nums">
            {showRepo ? pull.repo : ""}#{pull.number}
          </span>
          <span className="text-muted-soft">·</span>
          <Avatar user={pull.author} size={14} />
          <span>
            <span className="text-body-strong">{pull.author.login}</span> opened {relativeTime(pull.createdAt)}
          </span>
          <span className="text-muted-soft">·</span>
          <code className="max-w-[260px] truncate font-mono text-[11px]">{pull.headRef}</code>
          <span className="text-muted-soft">→</span>
          <code className="font-mono text-[11px]">{pull.baseRef}</code>
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 type-caption tabular-nums">
        <span className="font-mono">
          <span className="text-success-ink">+{pull.additions}</span>{" "}
          <span className="text-error-ink">−{pull.deletions}</span>
        </span>
        <span className="text-muted-soft" title="Last updated">
          {relativeTime(pull.updatedAt)}
        </span>
      </span>
    </button>
  );
}

function Tag({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-(--radius-pill) px-1.5 text-[11px] font-medium",
        className,
      )}
    >
      {children}
    </span>
  );
}

function ReviewTag({ decision }: { decision: PullSummary["reviewDecision"] }) {
  if (decision === "APPROVED")
    return (
      <Tag className="bg-success-soft text-success-ink">
        <CheckIcon size={11} /> Approved
      </Tag>
    );
  if (decision === "CHANGES_REQUESTED")
    return (
      <Tag className="bg-error-soft text-error-ink">
        <CircleXIcon size={11} /> Changes requested
      </Tag>
    );
  return null;
}
