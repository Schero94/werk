import type { Project } from "@shared/types";
import { ChartColumnIcon, GitPullRequestIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { CostTag } from "@/components/cost-tag";
import { ChevronRightIcon, SettingsIcon } from "@/components/icons";
import { artifactDetail, PROJECT_TABS, ProjectGlyph, type ProjectTabId } from "@/features/projects";
import { SETTINGS_TABS, type SettingsTabId } from "@/features/settings";
import { cn } from "@/lib/utils";

/** Where you are, and the thread's cost. Sits in the window's top bar, after its navigation buttons. */
export function Titlebar({
  settingsTab,
  projectTab,
  github = null,
  onGithubHome,
  projectSettings,
  project,
  tabs,
  showingUsage = false,
  cost,
  onShowCost,
  onNewThread,
}: {
  /** The settings tab being shown, or null outside settings. */
  settingsTab: SettingsTabId | null;
  /** The project section being shown, or null outside project editing. */
  projectTab: ProjectTabId | null;
  /** What the GitHub section shows, e.g. "repo#12", or null outside it. */
  github?: string | null;
  /** Back to the pull request list, from a pull request; absent on the list itself. */
  onGithubHome?: () => void;
  /** The project being edited, if any. */
  projectSettings: Project | undefined;
  project: Project | undefined;
  /** The thread's tabs, which end the breadcrumb after the project name. */
  tabs: ReactNode;
  /** The usage page is open; the breadcrumb names it instead of the thread. */
  showingUsage?: boolean;
  /** What the thread has cost so far in USD; hidden when absent. */
  cost?: number;
  /** Opens the cost breakdown, from the thread cost. */
  onShowCost?: () => void;
  /** The breadcrumb's project name opens a new thread in it. */
  onNewThread: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      {showingUsage ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <ChartColumnIcon size={14} />
            <BreadcrumbText className="text-ink">Usage</BreadcrumbText>
          </span>
        </Breadcrumb>
      ) : github !== null && !settingsTab ? (
        <Breadcrumb>
          {onGithubHome ? (
            <button
              type="button"
              className={cn(
                BREADCRUMB_ITEM,
                "cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink [-webkit-app-region:no-drag]",
              )}
              onClick={onGithubHome}
              title="All pull requests"
            >
              <GitPullRequestIcon size={14} />
              <BreadcrumbText>GitHub</BreadcrumbText>
            </button>
          ) : (
            <span className={BREADCRUMB_ITEM}>
              <GitPullRequestIcon size={14} />
              <BreadcrumbText>GitHub</BreadcrumbText>
            </span>
          )}
          <BreadcrumbSeparator />
          <BreadcrumbCurrent>{github}</BreadcrumbCurrent>
        </Breadcrumb>
      ) : settingsTab ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <SettingsIcon size={14} />
            <BreadcrumbText>Settings</BreadcrumbText>
          </span>
          <BreadcrumbSeparator />
          <BreadcrumbCurrent>{SETTINGS_TABS.find((t) => t.id === settingsTab)?.label}</BreadcrumbCurrent>
        </Breadcrumb>
      ) : projectTab ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <ProjectGlyph icon={projectSettings?.icon} size={14} />
            <BreadcrumbText>{projectSettings?.name}</BreadcrumbText>
          </span>
          <BreadcrumbSeparator />
          <BreadcrumbCurrent>{PROJECT_TABS.find((t) => t.id === projectTab)?.label}</BreadcrumbCurrent>
        </Breadcrumb>
      ) : (
        project && (
          <Breadcrumb>
            <button
              type="button"
              className={cn(
                BREADCRUMB_ITEM,
                "cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink",
              )}
              onClick={onNewThread}
              title={project.artifacts.map(artifactDetail).join("\n")}
            >
              <ProjectGlyph icon={project.icon} size={14} />
              <BreadcrumbText>{project.name}</BreadcrumbText>
            </button>
            <BreadcrumbSeparator />
            {tabs}
          </Breadcrumb>
        )
      )}
      <div className="flex-1" />
      {import.meta.env.DEV && (
        // The same accent as the logo tile in the sidebar, so the two always match.
        <span
          title="Development build (pnpm desktop)"
          className="mr-1.5 shrink-0 rounded-full bg-accent-3 px-2 py-px text-[10px] leading-4 font-semibold tracking-wide text-white uppercase"
        >
          Dev
        </span>
      )}
      {cost !== undefined && (
        <CostTag
          usd={cost}
          className="mr-1.5 type-caption text-muted-soft [-webkit-app-region:no-drag]"
          onClick={onShowCost}
        >
          Thread cost so far
        </CostTag>
      )}
    </div>
  );
}

function Breadcrumb({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("flex min-w-0 items-center gap-0.5 type-small font-medium [&_svg]:shrink-0", className)}
      {...props}
    />
  );
}

const BREADCRUMB_ITEM =
  "inline-flex h-7 max-w-[240px] min-w-0 items-center gap-1.5 rounded-(--radius-sm) px-2 text-muted-ink";

function BreadcrumbText({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("truncate text-body-strong", className)} {...props} />;
}

function BreadcrumbCurrent({ className, ...props }: ComponentProps<"span">) {
  return <BreadcrumbText className={cn("px-2 text-ink", className)} {...props} />;
}

function BreadcrumbSeparator() {
  return <ChevronRightIcon size={12} className="text-muted-soft" />;
}
