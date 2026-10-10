import type { GithubUser } from "@shared/types";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** A GitHub user's picture, or their initial when it can't be loaded. */
export function Avatar({ user, size = 20, className }: { user: GithubUser; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  if (!user.avatarUrl || failed) {
    return (
      <span
        style={{ ...style, fontSize: Math.round(size * 0.5) }}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full bg-accent-3 font-semibold text-on-accent-3 uppercase",
          className,
        )}
      >
        {user.login[0]}
      </span>
    );
  }
  return (
    <img
      src={`${user.avatarUrl}${user.avatarUrl.includes("?") ? "&" : "?"}s=${size * 2}`}
      alt=""
      style={style}
      className={cn("shrink-0 rounded-full bg-surface-card", className)}
      onError={() => setFailed(true)}
    />
  );
}

export const FIELD =
  "block w-full rounded-(--radius-input) border border-input-border bg-surface px-2.5 py-1.5 type-body text-ink outline-none placeholder:text-muted-soft focus:border-hairline-strong focus:shadow-[0_0_0_3px_var(--color-focus-ring)]";

export const CARD = "rounded-(--radius-card) border border-hairline bg-surface";
