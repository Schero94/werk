# Link worktrees to Linear issues

## Problem

With several worktrees and threads open, the sidebar shows branch names and thread titles, but not where each piece of
work stands: which ticket it belongs to, whether that ticket is in progress, in review or blocked, and what its pull
request is doing. That status lives in Linear and GitHub, so finding it means opening both.

## Goal

Each worktree shows the Linear issue it works on and the state of its pull request, in one compact header line. The
thread list can be grouped by the issue's status, and a thread with an issue gets an Issue tab in the right panel.
Loop only reads Linear; status changes stay in Linear and its GitHub integration.

| Today                            | Grouped by issue status            | Issue tab                            |
| -------------------------------- | ---------------------------------- | ------------------------------------ |
| ![](linear-issue-link/today.png) | ![](linear-issue-link/grouped.png) | ![](linear-issue-link/issue-tab.png) |

## Scope

| In                                                              | Out                                                                |
| --------------------------------------------------------------- | ------------------------------------------------------------------ |
| One Linear issue per thread, the worktree showing its first one | Several issues per worktree; related issues                        |
| Linking from the branch name, PR, first message, or by hand     | The agent guessing a link from the conversation                    |
| Issue ID and title in the worktree header, linking to Linear    | Changing the issue's status, assignee or comments from Loop        |
| A compact PR mark on the worktree header, linking to the PR     | All PRs attached to the issue                                      |
| An Issue tab (read-only) for threads with an issue              | Moving issues on PR events (Linear's GitHub integration does that) |
| Grouping the thread list by the issue's status                  | An overview page or board view grouped by issue                    |

## The link

- **Owner.** A thread owns its link (`ThreadSummary.issue`). A worktree shows the issue of its oldest thread that has
  one; a thread whose issue differs from its worktree's shows its own ID as a small link on its row. A thread in the
  main checkout has its own link like any other.
- **Shape.** `{id: string | null; source: 'user' | 'start' | 'branch' | 'pr' | 'message'}`. `id: null` with source
  `user` means the user unlinked it, so automatic sources don't link it again.
- **Sources, highest first.**
  1. `user`: set or unlinked by hand. Never overwritten.
  2. `start`: the thread was started from the issue (Todos "Run in Loop").
  3. `branch`: an issue ID in the worktree's branch name (`flo/cet-1296-tool-node-step`).
  4. `pr`: an issue ID in the branch PR's title or body (`Fixes CET-123`).
  5. `message`: an issue ID or Linear issue URL in the thread's first message.

  A source only replaces a link from a lower source, except that a branch or PR link follows its branch or PR when it
  names another issue. Automatic links are set silently.

- **Which IDs count.** Only IDs whose team key belongs to one of the user's teams (Linear `get_user` with `me`), so
  strings like `UTF-8` or `ISO-8601` never match.

## Reading Linear

- Through the Linear MCP connection the Todos feature already uses (`mcp.callToolRaw`, server `linear` unless the
  Todos Linear source names another). No API key of its own.
- `get_issue` per linked issue (ID, title, URL, status name and type, team, assignee, priority, labels, description,
  attachments), cached 60 s. `list_issue_statuses` per team, cached 10 min. `get_user` `me` for the team keys,
  cached 10 min.
- The renderer asks for a project's issues the way it asks for PRs: every ~65 s while the window is focused and on
  focus. When Linear isn't connected, nothing shows and nothing errors.

## Sidebar

- **Worktree header.** With an issue: Linear's status icon and the ID in mono, then the issue title in the normal
  sidebar font in place of the worktree name. The full branch stays in the tooltip. The ID opens the issue in the
  default browser.
- **PR mark.** On the worktree header, for the branch's PR only: the PR icon in its state's colour (draft grey, open
  green, merged purple, closed red); a dot on it while CI fails (red) or runs (amber); a check once approved; a speech
  bubble when changes are requested. The rest is in the tooltip. A click opens the PR. It shows whenever `gh` is
  signed in, which replaces the "Show PR status in thread lists" setting and the per-thread PR line.
- **Group by.** An icon next to ⋯ in the Threads row switches between grouping by place (today) and by issue status.
  Grouped, worktrees sit under their issue's status, in this order: No issue (main lives there), then the team's
  statuses by type (started, unstarted, backlog), keeping the team's order within a type (In Progress, Review,
  Blocked, Todo, Backlog), then Done and Canceled, folded. Statuses with the same name across teams share a group. A
  main-checkout thread with an issue shows under No issue and under its issue's status.

## Issue tab

Second in the right panel, after Source control, only for threads with an issue. It shows the title, status,
assignee, priority, labels, an Open in Linear button, the branch's PR and the description. Its ⋯ menu changes or
unlinks the link (Loop's link only, not the issue). A thread without an issue can link one from its row menu.

## Layers

Each is a branch stacked on the one before.

1. `flo/issue-link`: this document; the link on threads, its sources and the Linear reads in the host; host API.
2. `flo/issue-header`: the ID and title in the worktree header, the thread's own ID, and the Issue tab.
3. `flo/pr-mark`: the PR mark on the worktree header, replacing the PR line setting.
4. `flo/group-by-issue`: the Group by switch.
