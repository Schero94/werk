import type { PullSummary, Workspace } from "@shared/types";
import { ChevronDownIcon, GitPullRequestDraftIcon, GitPullRequestIcon, LoaderIcon, RefreshCwIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProjectGlyph } from "@/features/projects";
import { SidebarAction, SidebarScroll, SidebarSection } from "@/features/sidebar";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import type { Github, RoleFilter } from "./use-github";

const FILTERS: { id: RoleFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "author", label: "Created" },
  { id: "assignee", label: "Assigned" },
  { id: "reviewer", label: "Review" },
];

const ROLE_TITLES: { id: Exclude<RoleFilter, "all">; label: string }[] = [
  { id: "reviewer", label: "Review requested" },
  { id: "assignee", label: "Assigned to you" },
  { id: "author", label: "Created by you" },
];

/** The GitHub section's sidebar: which project, and its pull requests that involve the user. */
export function GithubSidebar({ github, workspace }: { github: Github; workspace: Workspace }) {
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
      : [
          {
            id: filter,
            label: FILTERS.find((f) => f.id === filter)!.label,
            pulls: pulls.filter((p) => p.roles.includes(filter)),
          },
        ];

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 px-2 pb-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-(--radius-sm) px-2 text-left type-small font-medium text-ink hover:bg-surface-card aria-expanded:bg-surface-card"
              />
            }
            disabled={workspace.projects.length === 0}
          >
            <ProjectGlyph icon={project?.icon} size={14} />
            <span className="min-w-0 flex-1 truncate">{project?.name ?? "No projects"}</span>
            <ChevronDownIcon size={13} className="shrink-0 text-muted-ink" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={4} className="min-w-56">
            {/* Base UI's group label throws outside a group, which blanked the whole window. */}
            <DropdownMenuGroup>
              <DropdownMenuLabel>Show pull requests for</DropdownMenuLabel>
              {workspace.projects.map((p) => (
                <DropdownMenuItem key={p.id} onClick={() => github.chooseProject(p.id)}>
                  <ProjectGlyph icon={p.icon} size={13} />
                  <span className="truncate">{p.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <SidebarAction
          onClick={() => void github.reload()}
          disabled={loading || !project}
          title="Refresh"
          aria-label="Refresh pull requests"
        >
          <RefreshCwIcon size={13} className={cn(loading && "animate-spin")} />
        </SidebarAction>
      </div>

      <div className="flex shrink-0 gap-1 px-3 pb-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => github.setFilter(f.id)}
            className={cn(
              "inline-flex h-6 cursor-pointer items-center gap-1 rounded-(--radius-pill) px-2 type-caption text-muted-ink transition-colors hover:bg-surface-card hover:text-ink",
              filter === f.id && "bg-surface text-ink shadow-(--shadow-sm) hover:bg-surface",
            )}
          >
            {f.label}
            {list && <span className="text-muted-soft tabular-nums">{count(f.id)}</span>}
          </button>
        ))}
      </div>

      <SidebarScroll>
        {!project ? (
          <Hint>Add a project to see its pull requests.</Hint>
        ) : !list ? (
          <Hint>
            <LoaderIcon size={13} className="animate-spin" /> Loading pull requests…
          </Hint>
        ) : list.error ? (
          <p className="mx-2 mt-2 rounded-(--radius-sm) bg-error-soft px-2.5 py-2 type-caption whitespace-pre-wrap text-error-ink">
            {list.error}
          </p>
        ) : list.repos.length === 0 ? (
          <Hint>None of {project.name}'s folders has a GitHub remote.</Hint>
        ) : groups.every((g) => g.pulls.length === 0) ? (
          <Hint>No open pull requests involve you in {list.repos.join(", ")}.</Hint>
        ) : (
          groups.map((g) => (
            <section key={g.id}>
              <SidebarSection>{g.label}</SidebarSection>
              <div className="flex flex-col gap-0.5">
                {g.pulls.map((p) => (
                  <PullRow
                    key={`${p.repo}#${p.number}`}
                    pull={p}
                    showRepo={list.repos.length > 1}
                    active={github.isOpen(github.selected, p)}
                    onClick={() => github.open({ repo: p.repo, number: p.number })}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </SidebarScroll>
    </>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="flex items-center gap-1.5 px-2 py-2 type-small text-muted-ink">{children}</p>;
}

function PullRow({
  pull,
  showRepo,
  active,
  onClick,
}: {
  pull: PullSummary;
  showRepo: boolean;
  active: boolean;
  onClick: () => void;
}) {
  const Icon = pull.draft ? GitPullRequestDraftIcon : GitPullRequestIcon;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full cursor-pointer gap-2 rounded-(--radius-sm) px-2 py-1.5 text-left transition-[background-color] duration-(--duration-fast) hover:bg-surface-card",
        active && "bg-surface shadow-(--shadow-sm) hover:bg-surface",
      )}
    >
      <Icon
        size={14}
        className={cn("mt-0.5 shrink-0", pull.draft ? "text-muted-soft" : "text-success-ink")}
        aria-label={pull.draft ? "Draft" : "Open"}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("line-clamp-2 type-small", active ? "text-ink" : "text-body-strong")}>{pull.title}</span>
        <span className="flex min-w-0 items-center gap-1 type-caption text-muted-soft">
          <span className="truncate">
            {showRepo ? pull.repo.split("/")[1] : ""}#{pull.number} · {pull.author.login}
          </span>
          <ReviewDot decision={pull.reviewDecision} />
          <span className="ml-auto shrink-0 tabular-nums">{relativeTime(pull.updatedAt)}</span>
        </span>
      </span>
    </button>
  );
}

function ReviewDot({ decision }: { decision: PullSummary["reviewDecision"] }) {
  if (decision !== "APPROVED" && decision !== "CHANGES_REQUESTED") return null;
  return (
    <span
      title={decision === "APPROVED" ? "Approved" : "Changes requested"}
      className={cn("size-1.5 shrink-0 rounded-full", decision === "APPROVED" ? "bg-success-ink" : "bg-error-ink")}
    />
  );
}
