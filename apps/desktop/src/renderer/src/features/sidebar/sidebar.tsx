import type { Project, ThreadSummary, Workspace } from "@shared/types";
import { ArchiveIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  SettingsIcon,
  SidebarIcon,
  SpinnerIcon,
  TrashIcon,
} from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { PROJECT_TABS, ProjectGlyph, type ProjectTabId } from "@/features/projects";
import { SETTINGS_TABS, type SettingsTabId } from "@/features/settings";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import {
  SidebarAction,
  SidebarFrame,
  SidebarLabel,
  SidebarMeta,
  SidebarNav,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
} from "./sidebar-parts";

const THREAD_LIMIT = 5;
const COLLAPSED_KEY = "rokura.collapsedProjects";

function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

export function Sidebar({
  workspace,
  creatingProject,
  onNewProject,
  onEditProject,
  onOpenSettings,
  onCollapse,
  settingsTab,
  onSettingsTab,
  onCloseSettings,
  projectTab,
  projectName,
  onProjectTab,
  onCloseProject,
  contextView,
  changesView,
  usage,
  onOpenThread,
}: {
  workspace: Workspace;
  creatingProject: boolean;
  onNewProject: () => void;
  onEditProject: (project: Project) => void;
  onOpenSettings: () => void;
  onCollapse: () => void;
  /** Non-null while settings is open; the sidebar then shows settings navigation. */
  settingsTab: SettingsTabId | null;
  onSettingsTab: (tab: SettingsTabId) => void;
  onCloseSettings: () => void;
  /** Non-null while an existing project is being edited; the sidebar then shows its sections. */
  projectTab: ProjectTabId | null;
  projectName: string;
  onProjectTab: (tab: ProjectTabId) => void;
  onCloseProject: () => void;
  /** Non-null while the context details page is open; the sidebar then lists the thread's user messages. */
  contextView: {
    turns: { text: string; steps: number }[];
    selected: number;
    onSelect: (index: number) => void;
    onClose: () => void;
  } | null;
  /** Non-null while the code review is open; the sidebar then shows the changed files. */
  changesView: { files: ReactNode; onClose: () => void } | null;
  /** The spend-at-a-glance card, shown under the app's name above the projects. */
  usage?: ReactNode;
  /** A thread was clicked, even the one already open, e.g. to leave a page shown over it. */
  onOpenThread?: () => void;
}) {
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
  };

  if (changesView) {
    return (
      <SidebarFrame>
        <SidebarTop>
          <HideSidebarButton onClick={onCollapse} />
        </SidebarTop>
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={changesView.onClose}>
            <ChevronLeftIcon size={14} />
            Back to chat
          </SidebarNav>
        </div>
        <SidebarScroll>
          <SidebarSection>Files changed</SidebarSection>
          {changesView.files}
        </SidebarScroll>
      </SidebarFrame>
    );
  }

  if (contextView) {
    return (
      <SidebarFrame>
        <SidebarTop>
          <HideSidebarButton onClick={onCollapse} />
        </SidebarTop>
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={contextView.onClose}>
            <ChevronLeftIcon size={14} />
            Back to chat
          </SidebarNav>
        </div>
        <SidebarScroll>
          <SidebarSection>Messages</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {contextView.turns.map((t, i) => (
              <SidebarNav
                // biome-ignore lint/suspicious/noArrayIndexKey: turns have no ids and never reorder
                key={i}
                active={contextView.selected === i}
                onClick={() => contextView.onSelect(i)}
                aria-current={contextView.selected === i ? "page" : undefined}
                className="h-auto flex-col items-start gap-0 py-1.5"
              >
                <span className="line-clamp-2 w-full whitespace-normal">{t.text || "(empty message)"}</span>
                <SidebarMeta className="text-left">
                  {t.steps} {t.steps === 1 ? "step" : "steps"}
                </SidebarMeta>
              </SidebarNav>
            ))}
          </div>
        </SidebarScroll>
      </SidebarFrame>
    );
  }

  if (settingsTab) {
    return (
      <SidebarFrame>
        <SidebarTop>
          <HideSidebarButton onClick={onCollapse} />
        </SidebarTop>
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={onCloseSettings}>
            <ChevronLeftIcon size={14} />
            Back
          </SidebarNav>
        </div>
        <SidebarScroll>
          <SidebarSection>Settings</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {SETTINGS_TABS.map((t) => (
              <SidebarNav
                key={t.id}
                active={settingsTab === t.id}
                onClick={() => onSettingsTab(t.id)}
                aria-current={settingsTab === t.id ? "page" : undefined}
              >
                <t.icon size={14} />
                {t.label}
              </SidebarNav>
            ))}
          </div>
        </SidebarScroll>
      </SidebarFrame>
    );
  }

  if (projectTab) {
    return (
      <SidebarFrame>
        <SidebarTop>
          <HideSidebarButton onClick={onCollapse} />
        </SidebarTop>
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={onCloseProject}>
            <ChevronLeftIcon size={14} />
            Back
          </SidebarNav>
        </div>
        <SidebarScroll>
          <SidebarSection className="truncate">{projectName}</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {PROJECT_TABS.map((t) => (
              <SidebarNav
                key={t.id}
                active={projectTab === t.id}
                onClick={() => onProjectTab(t.id)}
                aria-current={projectTab === t.id ? "page" : undefined}
              >
                <t.icon size={14} />
                {t.label}
              </SidebarNav>
            ))}
          </div>
        </SidebarScroll>
      </SidebarFrame>
    );
  }

  return (
    <SidebarFrame>
      <SidebarTop>
        <HideSidebarButton onClick={onCollapse} />
      </SidebarTop>
      {usage && <div className="shrink-0 px-2 pt-2">{usage}</div>}
      <SidebarScroll>
        <div className="group/projects mt-3 mb-1 flex items-center justify-between pr-1">
          <SidebarSection className="m-0">Projects</SidebarSection>
          <SidebarAction
            className={cn(
              "opacity-0 transition-opacity duration-(--duration-fast) group-hover/projects:opacity-100 focus-visible:opacity-100",
              creatingProject && "bg-hairline-soft text-ink opacity-100",
            )}
            onClick={onNewProject}
            title="New project"
            aria-label="New project"
          >
            <PlusIcon size={14} />
          </SidebarAction>
        </div>
        {workspace.projects.length === 0 && (
          <p className="px-2 py-1 type-small text-muted-ink">Your projects will show up here.</p>
        )}
        {workspace.projects.map((project) => {
          const open = !collapsed.has(project.id);
          const active = workspace.activeProjectId === project.id;
          const threads = workspace.threads.filter((t) => t.projectId === project.id && !t.archivedAt);
          const drafting = active && workspace.activeThreadId === null;
          return (
            <section key={project.id} className="[&+&]:mt-2">
              <SidebarRow>
                <SidebarRowMain
                  className="font-medium text-ink"
                  onClick={() => toggle(project.id)}
                  aria-expanded={open}
                >
                  <ChevronRightIcon
                    size={11}
                    className={cn(
                      "shrink-0 text-muted-ink transition-transform duration-(--duration-fast) ease-(--ease-out)",
                      open && "rotate-90",
                    )}
                  />
                  <ProjectGlyph icon={project.icon} size={14} className={active ? "text-ink" : "text-muted-ink"} />
                  <SidebarLabel>{project.name}</SidebarLabel>
                  {project.artifacts.length > 1 && (
                    <SidebarMeta title={`${project.artifacts.length} artifacts`}>
                      {project.artifacts.length}
                    </SidebarMeta>
                  )}
                </SidebarRowMain>
                {/* A project row's icons stay muted, even on a hovered action. */}
                <SidebarRowActions className="[&_svg]:text-muted-ink">
                  <ProjectMenu
                    project={project}
                    threadIds={threads.map((t) => t.id)}
                    onEdit={() => onEditProject(project)}
                    onNewThread={() => {
                      if (!open) toggle(project.id);
                      void window.rokura.newThread(project.id);
                    }}
                  />
                  <SidebarAction
                    onClick={() => {
                      if (!open) toggle(project.id);
                      void window.rokura.newThread(project.id);
                    }}
                    title="New thread"
                    aria-label="New thread"
                  >
                    <PlusIcon size={14} />
                  </SidebarAction>
                </SidebarRowActions>
              </SidebarRow>
              {open && (
                <ul className="mt-0.5">
                  {drafting && (
                    <li>
                      <SidebarRow active>
                        <span className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pr-2 pl-[29px] text-left type-small">
                          <SidebarLabel className="text-muted-ink italic">New thread</SidebarLabel>
                        </span>
                      </SidebarRow>
                    </li>
                  )}
                  {threads.slice(0, THREAD_LIMIT).map((thread) => (
                    <ThreadRow
                      key={thread.id}
                      thread={thread}
                      active={workspace.activeThreadId === thread.id}
                      onOpen={onOpenThread}
                    />
                  ))}
                  {threads.length > THREAD_LIMIT && (
                    <li>
                      <button
                        type="button"
                        className="h-7 w-full cursor-pointer rounded-(--radius-sm) pr-2 pl-[29px] text-left type-small text-muted-ink hover:bg-surface-card hover:text-ink"
                        onClick={() => onEditProject(project)}
                      >
                        {threads.length - THREAD_LIMIT} more…
                      </button>
                    </li>
                  )}
                  {threads.length === 0 && !drafting && (
                    <li>
                      <button
                        type="button"
                        className="h-7 w-full cursor-pointer rounded-(--radius-sm) pr-2 pl-[29px] text-left type-small text-muted-ink hover:bg-surface-card hover:text-ink"
                        onClick={() => void window.rokura.newThread(project.id)}
                      >
                        Start a thread
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </section>
          );
        })}
      </SidebarScroll>
      <div className="shrink-0 border-t border-hairline-soft p-2">
        <SidebarNav onClick={onOpenSettings}>
          <SettingsIcon size={14} />
          Settings
        </SidebarNav>
      </div>
    </SidebarFrame>
  );
}

/** The project row's menu: everything you can do with it, including opening the edit page. */
function ProjectMenu({
  project,
  threadIds,
  onEdit,
  onNewThread,
}: {
  project: Project;
  /** The project's threads that aren't archived yet. */
  threadIds: string[];
  onEdit: () => void;
  onNewThread: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<SidebarAction title="Project actions" aria-label={`Actions for ${project.name}`} />}
      >
        <MoreIcon size={14} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="min-w-48">
        <DropdownMenuItem onClick={onNewThread}>
          <PlusIcon size={13} />
          New thread
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEdit}>
          <PencilIcon size={13} />
          Edit project
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={threadIds.length === 0}
          onClick={() => {
            const n = threadIds.length;
            const what = n === 1 ? "its thread" : `all ${n} threads`;
            if (confirm(`Archive ${what} in "${project.name}"? Running threads are stopped.`)) {
              void window.rokura.archiveThreads(threadIds, true);
            }
          }}
        >
          <ArchiveIcon size={13} />
          Archive all threads
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => {
            if (confirm(`Delete "${project.name}" and all of its threads? Nothing on disk is touched.`)) {
              void window.rokura.deleteProject(project.id);
            }
          }}
        >
          <TrashIcon size={13} />
          Delete project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HideSidebarButton(props: ComponentProps<typeof SidebarAction>) {
  return (
    <SidebarAction title="Hide sidebar" aria-label="Hide sidebar" {...props}>
      <SidebarIcon size={15} />
    </SidebarAction>
  );
}

function ThreadRow({ thread, active, onOpen }: { thread: ThreadSummary; active: boolean; onOpen?: () => void }) {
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
            className="mr-1 ml-[25px] h-6 min-w-0 flex-1 rounded-(--radius-xs) border-hairline-strong bg-surface px-1 py-0 type-small text-ink outline-3 outline-focus-ring outline-solid focus-visible:border-hairline-strong md:text-(length:--text-small-size)"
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
              className="pl-[29px]"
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
