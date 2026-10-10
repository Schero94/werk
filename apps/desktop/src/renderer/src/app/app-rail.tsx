import { GitPullRequestIcon, MessageSquareIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { SettingsIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type RailView = "chat" | "github" | "settings";

/** The narrow column of app sections left of the sidebar. It stays when the sidebar is hidden. */
export function AppRail({
  view,
  onChat,
  onGithub,
  onSettings,
}: {
  view: RailView;
  onChat: () => void;
  onGithub: () => void;
  onSettings: () => void;
}) {
  return (
    // The background shorthand also overrides the paper layers the mailchimp theme gives [data-chrome].
    <nav
      data-chrome="rail"
      aria-label="Sections"
      className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-hairline-soft py-3 [background:var(--color-canvas)]"
    >
      <RailButton active={view === "chat"} onClick={onChat} title="Chat" aria-label="Chat">
        <MessageSquareIcon size={17} />
      </RailButton>
      <RailButton active={view === "github"} onClick={onGithub} title="GitHub" aria-label="GitHub pull requests">
        <GitPullRequestIcon size={17} />
      </RailButton>
      <RailButton active={view === "settings"} onClick={onSettings} title="Settings" aria-label="Settings">
        <SettingsIcon size={17} />
      </RailButton>
    </nav>
  );
}

function RailButton({ active, className, ...props }: ComponentProps<typeof Button> & { active: boolean }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-current={active ? "page" : undefined}
      className={cn(
        "size-9 cursor-pointer rounded-(--radius-sm) text-muted-ink hover:bg-surface-card hover:text-ink",
        active && "bg-surface text-ink shadow-(--shadow-sm) hover:bg-surface",
        className,
      )}
      {...props}
    />
  );
}
