# Remote-ready: plan

Prepare today's desktop features so a later headless host (laptop server or cloud container) and a mobile client can reuse them, without building any cloud piece now. Every step below ships value on desktop alone and keeps the app working the same way.

Target shape later: `apps/desktop` and `apps/server` both run `packages/host`; clients (desktop renderer, mobile PWA) talk to a host over a transport; threads sync through git shadow refs plus their event journal.

## Principles

1. **Nothing in the agent path imports Electron.** Electron stays at the edges: windows, native dialogs, `shell`, `nativeImage`, `safeStorage`.
2. **Paths come from config.** No `app.getPath` below the edge; the host receives a `dataDir`.
3. **Secrets behind an interface.** `SecretStore` works on desktop through `safeStorage` today, and later through env vars or a secrets manager.
4. **The transport is replaceable.** Handlers take typed requests and emit typed events; IPC is just one adapter.
5. **IDs, not paths.** Threads refer to `projectId`, a repo remote and a branch, never a host-local worktree path.
6. **Each capability declares where it can run.** Terminals, previews and dialogs are `local-only`; clients hide what the host can't do.
7. **The journal is the source of truth.** Thread state can be rebuilt from `<id>.journal.jsonl`, so it can be shipped elsewhere.

## Phases

### 1. Extract `packages/host` (no behaviour change)

- Move `apps/desktop/src/main/runtime.ts`, `thread-registry.ts`, `thread-recovery.ts`, `stores/*` and the non-Electron `ipc/*-handlers.ts` into `packages/host`.
- `createHost({ dataDir, secrets, sandboxFactory, platform })` returns the dispatcher plus an event emitter.
- Desktop's `main/index.ts` builds the host with `app.getPath('userData')` and `ElectronSecretStore`.
- Guard: add an oxlint/knip rule (or a test) failing if `packages/host` or `packages/core` imports `electron`.
- Done when: desktop runs unchanged and `packages/host` boots in a plain Node test with a temp `dataDir`.

### 2. Make the transport an adapter

- Move the channel list in `shared/ipc-channels.ts` and the schemas in `shared/ipc.ts` into `packages/protocol` as one `HostApi` contract (invoke methods + push events).
- `main/ipc/register.ts` becomes `ipcAdapter(host)`; `window.ts`'s `webContents.send` becomes a subscriber on the host emitter.
- Add an in-process `memoryAdapter` used by tests; this proves a second transport works without writing a WebSocket server.
- Mark each method `capability: 'portable' | 'local-only'` (terminal, tabs, dialog, shell, preview are local-only).

### 3. Sandbox and platform seams

- Confirm `packages/sandbox/src/types.ts` is the only thing `runtime.ts` depends on; `LocalSandbox`/seatbelt is chosen by `sandboxFactory`.
- Add a `NoopSandbox` test backend (non-macOS CI) so the seam is exercised; the Linux backend comes later.
- Move `shell-path.ts` detection behind `platform`.

### 4. Repo identity instead of paths

- Store on each project: git remote URL and default branch, plus the local path as a per-host binding.
- Store on each thread: `branch` and `baseCommit`; resolve the worktree path at runtime from `dataDir/worktrees`.
- Audit `worktree-handlers.ts`, `branch-sync.ts` and thread records for persisted absolute paths and migrate them.

### 5. Thread snapshots (local only, opt-in)

- `snapshotThread(id)`: capture the worktree including uncommitted and untracked files (temp index → commit) to `refs/rokura/<thread-id>`, respecting `.gitignore`, with a size cap and a secret-file exclude list.
- Trigger at turn end and on app quit. Push to remote only behind a setting (off by default).
- `restoreThread(id, ref)` checks a snapshot out into a fresh worktree. This is useful today as "undo the agent's turn".
- Add a journal cursor (`lastSyncedSeq`) to the thread record; it does nothing yet.

### 6. Ownership lease (stub)

- Thread record gains `owner: { hostId, since }`; the local host always owns. The field exists so a sync store can enforce single-writer later.

## Explicitly not now

WebSocket server, auth and pairing, `apps/server`, cloud containers, Linux sandbox, GitHub App, mobile app, sync backend.

## Order and size

1 → 2 are the core (largest, mostly mechanical moves). 3 and 4 are small and can run in parallel after 1. 5 is independent and the most user-visible. 6 is a few lines.

## Open questions

- Does `packages/protocol` already hold `ClientMsg` in a form that `HostApi` can extend, or does it need splitting?
- Where should `hostId` come from (generated once into `dataDir`)?
- Should snapshot refs be pushed to the user's origin or to a separate remote?
