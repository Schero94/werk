# Cloud as a place: plan

Every project with a git repository gets a **Cloud** place in the sidebar next to Local. It works exactly like Local: a checkout with a branch picker, worktrees, threads, and the same git actions. The only difference is that it runs on a cloud machine instead of this computer.

Builds on [cloud](./cloud.md) (cloud sandbox, provider adapter, `GitHost`). It replaces that plan's one box per thread on `rokura/<thread>` with one machine per project.

## Principles

1. **Same features, same UI.** Cloud mirrors Local. Where a place runs is the only difference.
2. **Git projects only.** Cloud works on a clone of the project's repository, so a project without git has no Cloud place. The host refuses cloud threads for it too.
3. **One machine per project.** It holds Cloud's checkout (current branch) and the cloud worktrees, and it starts from a saved snapshot.
4. **Setup happens once and is barely visible.** "Cloud isn't set up" page → setup thread → snapshot.
5. **Secrets never land in the repo or the snapshot.** They are delivered to the machine each time it starts.
6. **Work comes back as ordinary git.** Push and pull through origin, open a cloud branch locally, or send a local worktree up.

## Built so another client can plug in later

There's no mobile work in this plan. The desktop build follows these rules so a later client (mobile) can be added without rework:

- All Cloud code lives in `packages/host`, none in Electron main.
- Place calls (`Place = {projectId, worktreeId, placement}`) and setup progress are portable `HostApi` calls and thread events. They use ids, never host paths.
- The cloud machine's record is tied to the project's repository remote, not stored only in desktop settings.
- Secrets reach the machine through a secret-source interface. Picking local files is the first source.
- The UI checks what a place supports (terminal, previews). It doesn't check whether it's running on desktop.
- The provider is an adapter (`CloudProvider`). Daytona is the first one, and no screen names it.

## Steps

0. **Done.** The Cloud group shows in the sidebar, only for projects with git (`project-threads.tsx`).
1. **Git on any machine (no behaviour change).** **Done.** `git.ts` is a `Git` class over a `GitHost`, and `localRepos` is this computer's. `worktrees.ts`, `conflicts.ts` and `branch-sync.ts` take an optional `Git`, defaulting to local. `GitHost` gained `gitRaw`, `exists`, `realpath`, `mkdir` and `readFile`, implemented locally and on the cloud box.
2. **One machine per project.** `CloudMachines` in `packages/host` keeps one record per project (machine id, current branch, worktrees, snapshot id). A thread's sandbox is the machine plus its checkout path. The per-thread `rokura/<id>` boxes go away.
3. **Placement on place calls.** Branch, worktree, sync, pull, merge, remove and conflict calls take a placement. Handlers pick the `Git` and the roots for that placement. Each place gets its own lock.
4. **Real Cloud sidebar.** The branch picker, Pull, Update/Merge, New worktree and cloud worktree groups, as in the preview.
5. **Setup.** The "Cloud isn't set up" page leads to a setup thread (clone, install, test, choose secret files), which ends by saving a snapshot.
6. **Secrets.** The secret source delivers the chosen values to the machine on every start. They are never put in the snapshot or in commits.
7. **Moving work.** Push and pull through origin. "Open locally" fetches a cloud branch into a local worktree, and "Run in cloud" sends a local worktree up as a bundle plus a patch.
8. **Parity extras.** A terminal on the machine, forwarded preview ports, and the conflicts page over `GitHost`.

## Open

- The agent loop stays on this computer for now, so it must be on while a cloud thread runs.
- Check Daytona's exec time limits for long `git fetch` and `git pull`.
- Do cloud worktrees need a small cloud marker, or is sitting under the Cloud header enough?
