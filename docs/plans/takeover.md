# Takeover: plan

A thread doesn't belong to a device. Where it runs (laptop main checkout, laptop worktree, Daytona, later a phone-driven host) is decided by the user when they open it somewhere else, not when it's created. The thread record carries enough to rebuild its workspace anywhere; the user picks how.

Builds on [remote-ready](./remote-ready.md): base commits and repo identity (phase 4), snapshots (phase 5), owner lease and sync cursor (phase 6).

## Principles

1. **The thread is the record; the workspace is derived.** Transcript + base commit + per-turn diffs rebuild the files on any host.
2. **Capture outcomes, not actions.** Store the diff each turn produced, not the tool calls. That covers formatters, codegen, installs and hand edits too.
3. **Snapshots are the fast path, diffs the fallback.** A pushed snapshot restores exactly; diffs travel with the thread when nothing was pushed.
4. **The user decides.** Where to run, how to bring changes over, and what to do when they don't apply are choices shown to the user, never made silently.
5. **One writer at a time.** The owner lease is claimed on takeover; the old owner hands over if it's reachable.

## Phases

### 1. Snapshot every thread, not just worktrees

- Main-checkout ("Local") threads also snapshot at turn end, to `refs/rokura/<thread-id>`, without touching the user's index or HEAD (temp index, as today).
- Gives "undo the agent's turn" and wipe recovery everywhere.

### 2. Per-turn diffs in the thread record

- At turn end, after the snapshot: `git diff <previous snapshot or baseCommit> <new snapshot>` per repo, stored with the turn (`turnDiffs/<seq>.patch` beside the journal, referenced by seq).
- Same secret excludes as snapshots. Binary or files over the cap are recorded as "not carried" (path + hash), not dropped silently.
- Record the snapshot's tree hash per turn so a rebuild can be verified.
- Main-checkout threads also record their base (HEAD at thread start, plus the branch).

### 3. Rebuild a workspace from a thread

- `rebuildWorkspace(thread, target)`: check out `baseCommit` from the repo's remote, then either restore the pushed snapshot or apply the turn diffs in order (`git apply --3way`).
- Verify against the recorded tree hash; report per-file what matched, what conflicted, what wasn't carried.

### 4. Takeover

- Opening a thread owned by another host shows a takeover sheet:
  - **Where to run:** this device (new worktree or main checkout), Daytona (once it exists), or "keep it on <host>" (read-only view).
  - **How to bring changes:** pushed snapshot (exact, if available), turn diffs, or start from the branch as pushed.
  - **Not carried / conflicts:** listed with choices: skip, take the other side, or ask the agent to resolve.
- Claiming moves `owner` to this host. If the old owner is reachable it snapshots, pushes and releases first; if not, the user confirms taking over a stale lease.
- The old host sees the thread as "running on <host>" and can take it back the same way.

### 5. Daytona as a takeover target

- `DaytonaSandbox` implementing `Sandbox`; async/lazy creation in the factory.
- Provisioning is phase 3's rebuild, run inside the sandbox.
- Host-side git (commit, conflicts, diffs, previews) goes through the sandbox or is hidden for Daytona threads.
- Lifecycle: stop on idle, reuse by id stored on the thread, API key in encrypted settings.

## Not now

Transport/server, pairing, mobile client, sync backend. Phases 1-4 work between two folders on one laptop, which is how they get tested.

## Open questions

- Where do turn diffs sync from when nothing is pushed? (Today: they ride with the journal; the sync backend is later.)
- Size cap for carried diffs, and whether the user can raise it per thread.
- Should a stale-lease takeover require the old host to confirm when it comes back online?
