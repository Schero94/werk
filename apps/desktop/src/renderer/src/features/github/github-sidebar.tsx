import type { Workspace } from "@shared/types";
import { ChevronLeftIcon } from "@/components/icons";
import { ProjectGlyph } from "@/features/projects";
import { SidebarNav, SidebarScroll, SidebarSection } from "@/features/sidebar";
import type { Github } from "./use-github";

/**
 * The GitHub section's sidebar. On the list: which project's pull requests it shows. In a pull request: the way back
 * to the list, and the pull request's changed files, which the pull request page puts in the slot here.
 */
export function GithubSidebar({ github, workspace }: { github: Github; workspace: Workspace }) {
  if (github.selected) {
    return (
      <>
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={() => github.open(null)}>
            <ChevronLeftIcon size={14} />
            Pull requests
          </SidebarNav>
        </div>
        <SidebarScroll ref={github.setTreeSlot} />
      </>
    );
  }

  return (
    <SidebarScroll>
      <SidebarSection>Pull requests for</SidebarSection>
      {workspace.projects.length === 0 ? (
        <p className="px-2 py-2 type-small text-muted-ink">Add a project to see its pull requests.</p>
      ) : (
        <div className="flex flex-col gap-0.5">
          {workspace.projects.map((p) => {
            const active = github.project?.id === p.id;
            return (
              <SidebarNav
                key={p.id}
                active={active}
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  if (!active) github.chooseProject(p.id);
                  github.open(null);
                }}
              >
                <ProjectGlyph icon={p.icon} size={14} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
              </SidebarNav>
            );
          })}
        </div>
      )}
    </SidebarScroll>
  );
}
