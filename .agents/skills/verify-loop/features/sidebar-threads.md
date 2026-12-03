# Sidebar and threads

## Sub-features

- New thread (home screen "What would you like to do in demo?", with Recent threads).
- Place rows under a project: the branch ("main"), each worktree ("feat-x"), or "Threads" for a project without git.
  No thread rows: each place shows its thread count and a status dot. Clicking the row starts a new thread there;
  clicking the dot opens the thread that needs you.
- Threads are switched, renamed and archived from the title bar: thread title (shows the conversation) and its
  chevron "Switch thread" (New thread, the place's threads, Rename thread, Copy thread ID, Archive thread).
- Rail: Home, Bots, Find, the projects, New project, then Memory (dot when suggestions wait) and Settings.

## Driving it with loopctl

New thread in a place:

```sh
pnpm loopctl click button feat-x --task t          # or "Threads" in a project without git
pnpm loopctl send "hi" --task t
pnpm loopctl call getWorkspace --task t            # the thread's worktreeId / projectId
```

End state: the path reads "demo / feat-x / New thread"; after the send the row's count goes up.

Open the thread that needs you: `snapshot --interactive`, then click the button named
"Open <title>, a thread finished, not read yet" (the place's dot).

Switch, rename, archive:

```sh
pnpm loopctl click button "Switch thread" --task t
pnpm loopctl click menuitem "Rename thread" --task t   # or double-click the thread title in the path
```

Archive end state: the thread in `getWorkspace().threads` has a numeric `archivedAt` (there is no `archived` flag).

## Gotchas

- The row's count is covered by its hover actions (… and compose); move the mouse away before a screenshot.
- Rail button names include what needs you ("Memory · 1 suggestion"); match with `/^Memory/`.
- Don't click "New project": it opens a native folder picker. Use `seed project <name>`.
