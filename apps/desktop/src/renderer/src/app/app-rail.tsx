import { BotIcon, GitPullRequestIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { SettingsIcon } from "@/components/icons";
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
      className="flex w-14 shrink-0 flex-col items-center gap-3 pt-2.5 [background:var(--color-floor)]"
    >
      <RailButton active={view === "chat"} onClick={onChat} label="Chat" icon={<BotIcon size={17} />} />
      <RailButton
        active={view === "github"}
        onClick={onGithub}
        label="GitHub"
        aria-label="GitHub pull requests"
        icon={<GitPullRequestIcon size={17} />}
      />
      <RailButton
        active={view === "settings"}
        onClick={onSettings}
        label="Settings"
        icon={<SettingsIcon size={17} />}
      />
    </nav>
  );
}

/** A section: its icon on a tile, which lifts off the floor when it's the current one, and its name underneath. */
function RailButton({
  active,
  label,
  icon,
  className,
  ...props
}: ComponentProps<"button"> & { active: boolean; label: string; icon: ReactNode }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/rail flex w-12 cursor-pointer flex-col items-center gap-0.75 text-muted-ink outline-none transition-colors duration-(--duration-fast) ease-(--ease-out) hover:text-ink",
        active && "text-ink",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          "flex size-8.5 items-center justify-center rounded-[9px] transition-[background-color,box-shadow] duration-(--duration-fast) ease-(--ease-out) group-hover/rail:bg-floor-hover group-focus-visible/rail:outline-3 group-focus-visible/rail:outline-focus-ring group-focus-visible/rail:outline-solid",
          active && "bg-surface shadow-(--shadow-card-edge) group-hover/rail:bg-surface",
        )}
      >
        {icon}
      </span>
      <span className="text-[10.5px]/3 font-medium">{label}</span>
    </button>
  );
}
