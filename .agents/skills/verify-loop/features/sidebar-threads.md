# Sidebar and threads

## Sub-features

- New thread (home screen "What should we build in demo?", with Recent threads).
- Thread rows under a project and branch; open by click.
- Rename inline (double-click), archive (row action), row menu ("Actions for …" → "Report a problem…").
- Sidebar nav: Chat, Memory, Settings, Inbox (with unread count), Automations, New project.

## How to get to it (user POV)

The left sidebar lists projects ("demo"), each with a branch row ("main") and its threads. Hover a thread row to
see its actions; double-click its title to rename.

## Driving it with loopctl

New thread:

```sh
pnpm loopctl click button "New thread" --task t
pnpm loopctl snapshot --root main --task t
```

End state: heading "What should we build in demo ?" and "RECENT THREADS"; `call getWorkspace` has
`activeThreadId: null`.

Rename (the field exists only while focused, so it's one command):

```sh
pnpm loopctl snapshot --interactive --task t      # the row's ref; an open thread's title is also a tab
pnpm loopctl click e589 --double --then-press-first Meta+A --then-type "Hello file thread" --then-press Enter --task t
pnpm loopctl call getWorkspace --task t
```

End state: the row reads "Hello file thread"; `getWorkspace().threads[].title` has it; survives `reload`.

Archive:

```sh
pnpm loopctl snapshot --interactive --task t      # take the sidebar row's ref, not the tab's
pnpm loopctl hover e4301 --task t
pnpm loopctl click button "Archive thread" --task t
pnpm loopctl call getWorkspace --task t
```

End state: the row is gone; the thread in `getWorkspace().threads` has a numeric `archivedAt` (there is no
`archived` flag).

## Gotchas

- An open thread's title appears twice: as a tab (`(collapsed)`) and as the sidebar row. Use the row's ref.
- Right-clicking the row did not open a context menu in testing; archive is the row's hover button.
- The "Inbox" button's name includes the unread count ("Inbox 1"); use `/^Inbox/`.
- Don't click "New project": it opens a native folder picker. Use `seed project <name>`.
