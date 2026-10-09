import type { Project } from "@shared/types";
import { ChartColumnIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { CostTag } from "@/components/cost-tag";
import { ChevronRightIcon, ComposeIcon, SettingsIcon, SidebarIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { artifactDetail, PROJECT_TABS, ProjectGlyph, type ProjectTabId } from "@/features/projects";
import { SETTINGS_TABS, type SettingsTabId } from "@/features/settings";
import { cn } from "@/lib/utils";

/** The draggable strip above the page: where you are, and quick actions. */
export function Titlebar({
  sidebarOpen,
  settingsTab,
  projectTab,
  projectSettings,
  project,
  threadTitle,
  showingContext = false,
  showingChanges = false,
  toolTitle,
  showingUsage = false,
  cost,
  onShowCost,
  onCloseContext,
  onCloseChanges,
  onCloseTool,
  onShowSidebar,
  onNewThread,
  onOpenSettings,
}: {
  sidebarOpen: boolean;
  /** The settings tab being shown, or null outside settings. */
  settingsTab: SettingsTabId | null;
  /** The project section being shown, or null outside project editing. */
  projectTab: ProjectTabId | null;
  /** The project being edited, if any. */
  projectSettings: Project | undefined;
  project: Project | undefined;
  threadTitle: string | undefined;
  /** The thread's context page is open, so the breadcrumb gains a "Context" step. */
  showingContext?: boolean;
  /** The code review page is open, so the breadcrumb gains a "Code Review" step. */
  showingChanges?: boolean;
  /** The title of the tool tab in front (a terminal), which the breadcrumb names after the thread. */
  toolTitle?: string;
  /** The usage page is open; the breadcrumb names it instead of the thread. */
  showingUsage?: boolean;
  /** What the thread has cost so far in USD; hidden when absent. */
  cost?: number;
  /** Opens the cost breakdown, from the thread cost. */
  onShowCost?: () => void;
  /** Leaves the context page for its thread. */
  onCloseContext: () => void;
  /** Leaves the code review page for its thread. */
  onCloseChanges: () => void;
  /** Brings the conversation back to the front. */
  onCloseTool: () => void;
  onShowSidebar: () => void;
  /** The breadcrumb's project name opens a new thread in it. */
  onNewThread: () => void;
  onOpenSettings: () => void;
}) {
  const subpage = showingContext
    ? { label: "Context", close: onCloseContext }
    : showingChanges
      ? { label: "Code Review", close: onCloseChanges }
      : toolTitle
        ? { label: toolTitle, close: onCloseTool }
        : null;
  return (
    // With the sidebar hidden, the title bar sits under the macOS window controls.
    <header className="flex h-[52px] shrink-0 items-center gap-0.5 bg-transparent px-3 transition-[padding-left] duration-(--duration-sidebar) ease-(--ease-sidebar) [-webkit-app-region:drag] darwin:group-data-[sidebar=hidden]/app:pl-20 [&_button]:[-webkit-app-region:no-drag]">
      {/* The show-sidebar button grows in as the sidebar leaves, and folds away as it returns. */}
      <span
        className="inline-flex w-0 -translate-x-1.5 overflow-hidden opacity-0 [transition:width_var(--duration-sidebar)_var(--ease-sidebar),opacity_var(--duration-base)_var(--ease-out),translate_var(--duration-sidebar)_var(--ease-sidebar)] group-data-[sidebar=hidden]/app:w-[calc(var(--control-height-sm)+2px)] group-data-[sidebar=hidden]/app:translate-x-0 group-data-[sidebar=hidden]/app:opacity-100 group-data-[sidebar=hidden]/app:[transition-delay:0s,80ms,0s]"
        inert={sidebarOpen}
      >
        <TitlebarButton onClick={onShowSidebar} title="Show sidebar">
          <SidebarIcon size={15} />
        </TitlebarButton>
      </span>
      {showingUsage ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <ChartColumnIcon size={14} />
            <BreadcrumbText className="text-ink">Usage</BreadcrumbText>
          </span>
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
                "cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-card hover:text-ink",
              )}
              onClick={onNewThread}
              title={project.artifacts.map(artifactDetail).join("\n")}
            >
              <ProjectGlyph icon={project.icon} size={14} />
              <BreadcrumbText>{project.name}</BreadcrumbText>
            </button>
            <BreadcrumbSeparator />
            {subpage ? (
              <>
                <button
                  type="button"
                  className={cn(
                    BREADCRUMB_ITEM,
                    "cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-card hover:text-ink",
                  )}
                  onClick={subpage.close}
                >
                  <BreadcrumbText>{threadTitle ?? "New"}</BreadcrumbText>
                </button>
                <BreadcrumbSeparator />
                <BreadcrumbCurrent>{subpage.label}</BreadcrumbCurrent>
              </>
            ) : (
              <BreadcrumbCurrent>{threadTitle ?? "New"}</BreadcrumbCurrent>
            )}
          </Breadcrumb>
        )
      )}
      <div className="flex-1" />
      {cost !== undefined && (
        <CostTag
          usd={cost}
          className="mr-1.5 type-caption text-muted-soft [-webkit-app-region:no-drag]"
          onClick={onShowCost}
        >
          Thread cost so far
        </CostTag>
      )}
      {project && (
        <TitlebarButton onClick={onNewThread} title="New thread">
          <ComposeIcon size={15} />
        </TitlebarButton>
      )}
      {!sidebarOpen && (
        <TitlebarButton onClick={onOpenSettings} title="Settings">
          <SettingsIcon size={15} />
        </TitlebarButton>
      )}
    </header>
  );
}

function TitlebarButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="icon-sm" className={cn("text-muted-ink hover:text-ink", className)} {...props} />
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
