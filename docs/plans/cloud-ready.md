# Cloud-ready: plan

Prepare the app so that turning cloud on later is one switch for the user and one small change for us. This plan builds no new cloud feature. It fixes what would break the day cloud is switched on, and reshapes the code so that "where a thread runs" is decided in one place.

Builds on [cloud](./cloud.md) and [cloud-place](./cloud-place.md). Findings come from an audit of the `feat/cloud-version` branch on Nov 21, 2026.

## Why

A lot of cloud code already exists: the `CloudProvider` adapter with Daytona, a Cloud place per project, cloud git through `PlaceMachine`, a headless `apps/server` with pairing, and a web build of the renderer. But it was never run against real Daytona, the UI is switched off by hand in several places, and the rest of the app grew around it assuming threads run on this computer. If we flipped the switch today:

- Any agent command longer than about 15 seconds on a cloud machine would come back as timed out, and `command_stop` couldn't stop anything.
- A network blip while waking a machine would silently create a fresh one, dropping unpushed work and leaving the old machine running and billing.
- Secret files copied to the machine could be committed or snapshotted.
- A cloud thread's commit would take every other cloud thread's changes, and terminals, skills, search and export would quietly use the laptop's folder instead of the machine's.

## Where we are not ready

### 1. There is no single switch

- The renderer has `CLOUD_COMING_SOON = true` (`apps/desktop/src/renderer/src/features/sidebar/machine-side.ts:15`), a disabled "Coming soon" machine switch, a composer placement line that's only a tooltip (`composer/workspace-line.tsx`), and the sidebar's `MachineSwitch` was removed in d910aee6.
- The host turns cloud on as soon as a Daytona key is saved (`packages/host/src/cloud/cloud.ts:51-53`), so the host and the UI disagree.
- The feature-flag system (`renderer/src/features/feature-flags/feature-flags.ts`) lives in renderer `localStorage`; the host can't read it.
- Settings are Daytona-shaped everywhere: `settings.daytona`, `daytonaApiKey`, error messages, and the git token stored under `daytona`. A managed "n8n cloud" provider has no slot to fill.

### 2. "Where does this thread run?" is answered in about twenty places

- Placement is stored on the thread, the worktree and the draft selection, and worked out again in `app-context.ts:296`, `worktree-service.ts:214` and `git-queue.ts:36`.
- `ctx.runtime(projectId, null)` checks the UI's current draft placement, not the target's: thread starter, automations and agent review all validate against the wrong place.
- Tools learn about cloud four different ways: the sandbox description text, `instanceof CloudSandbox` in `canvas/page.ts:206`, placement checks in `composition/tools.ts:151,155`, or not at all.
- Renderer checks `local()` ("is the host on this machine?") where it needs "is this thread on this machine?": new terminal, new browser, reveal in Finder, attachments (`main-page.tsx:477-492`, `file-link.tsx:54-77`, `use-attachments.ts:80`).

### 3. Host code that reads the laptop for a cloud thread

- Skills, design theme and project folders for tools come from `sandboxMounts()` without a placement check (`app-context.ts:411-438`, `skill-handlers.ts:15`).
- Terminals open on the laptop for a Cloud place (`apps/desktop/src/main/ipc/terminal-handlers.ts:34-43`).
- Code search and open-file return nothing for cloud threads (`file-handlers.ts:254-264,528-558`).
- Export reports the laptop folder's branch and commit (`thread-bundle/export.ts:66-70`).
- Memory staleness checks look at laptop folders (`memory/memory-source.ts:130-176`).
- Attachments, spilled tool output and job logs are host paths, but `read_file` and `run_command` on a cloud thread look inside the machine.
- Fork drops `cloudBoxId` (`thread-index.ts:117`).

### 4. Duplicated local and cloud implementations

- Changes bar: `LocalThreadGit` (487 lines over `thread-commit.ts`) and `CloudGit` (211 lines) are separate. Cloud has no discard and no branch log, and `CloudThreadGit.shared()` returns `[]` (`git/thread-git/cloud.ts:33`) on the stale assumption that a thread is alone in its box. Cloud threads now share one machine per project.
- `otherThreads` compares `worktreeId` only, so Local-checkout and Cloud-checkout threads count as the same checkout (`thread-handlers.ts:498-503`).
- File viewer and save have a `findInCloud` path beside each local one.

### 5. The cloud sandbox can't do what the local one does

- `Job` runs every command with `timeoutMs: 0` (`packages/core/src/execution/jobs.ts:130`); Daytona turns that into a request that aborts after 15 s (`packages/sandbox/src/cloud/daytona.ts:109-127`).
- `CloudSandbox.exec` ignores `signal` and returns output only at the end (`cloud-sandbox.ts:261-281`): no live output, no background commands, no stop.
- The agent's own `git push` in the machine has no credentials; only host git gets the token.

### 6. Services outside the sandbox

- Stdio MCP servers always spawn on the host (`packages/mcp/src/manager.ts:124-131`); they can't see the machine's files, and on the server they'd run unsandboxed. Nothing enforces "remote MCP only" on a cloud host.
- MCP OAuth needs a localhost callback (`oauth.ts:192-196`).
- The browser tool reaches the laptop's `localhost`, not the machine's ports; `provider.previewUrl` is only used by one UI handler.
- Automations run on a `setInterval` in the desktop host, so the laptop must be awake.

### 7. Machine lifecycle, cost and safety

- A failed `start` makes a new box without telling the user or deleting the old one (`cloud-sandbox.ts:319-338`).
- `resetCloud` clears the record before deleting the box; if the delete fails the id is lost (`cloud-handlers.ts:171-178`).
- The provider has no `list` or `snapshot`, so leftover boxes can't be found and "start from a saved snapshot" isn't possible.
- Auto-stop is fixed at 15 minutes; `stopAll()` is never called; no spending limits.
- Provider errors are plain `Error`s and timeouts are found by matching message text.
- Secret files aren't added to `.git/info/exclude`, the project's chosen `secretFiles` aren't passed to snapshots, and they stay on the machine's disk.
- The "secret source" interface from cloud-place.md doesn't exist; on `apps/server`, secrets never reach the machine at all.

### 8. Second host (server) readiness

- `owner` is written on threads but never read; nothing stops two hosts writing one thread.
- The machine record is just `project.cloud.boxId`, with no provider, account or snapshot; `StoredCloud.remote` is never written, so a second host can't find the machine.
- Pairing: 6-digit code, no rate limit, any device can revoke any other, no TLS.
- Desktop keys are stored with `plainCipher` (`apps/desktop/src/main/electron-env.ts:148`) while the Cloud tab says "stored encrypted".

### 9. Tests can't catch any of this

- `localBoxes` keeps the "machine" in a real local folder, so host code that reads machine paths with `fs` passes.
- No contract suite runs the same scenarios against local and cloud sandboxes.
- `cloud-live.test.ts` only runs with a local `.env.cloud-test` and has no recorded pass.
- Baseline today: lint, typecheck and tests pass; `pnpm boundaries` fails on two `packages/core/scripts` files importing from `packages/host`, so `pnpm check` is red.

## Principles

1. **One switch, on the host.** `cloud.enabled` is a host setting. The UI and the agent read one derived state from the host and never decide on their own.
2. **One place resolver.** `placeOf(thread | draft) → Place` is the only way to find where something runs. Nothing else compares `placement`.
3. **One workspace object per thread.** Files, git, folders, search and commands for a thread go through its `ThreadWorkspace`. Host code never touches a thread's files any other way.
4. **Capabilities, not placement checks.** A place says what it supports (terminal, previews, stdio MCP, browser to localhost). UI and tools ask the place.
5. **Provider-neutral, managed-ready.** Settings and records name a provider kind; Daytona is one. A managed n8n provider later fills the same slot with a sign-in instead of keys.
6. **Never lose work, never leak secrets.** Lifecycle errors stop and ask; secrets are excluded by construction, not by convention.

## Steps

Each step ends with `pnpm check` green and desktop behaving exactly as before for local threads.

### 0. Groundwork and the bugs that bite on day one (small)

- Move the two `packages/core/scripts` imports off `packages/host` so `pnpm check` is green.
- Never send `timeoutMs: 0` to Daytona as a request deadline: no client deadline when unlimited, until step 4 replaces it with sessions.
- `prepare()`: create a new box only when the provider says the box no longer exists. On any other error, fail with a typed `SandboxError` the UI can show, and keep the record.
- `resetCloud`: delete the box first, clear the record after.
- Write chosen secret files into `.git/info/exclude` on the machine and pass `secretFiles` to snapshots.
- `otherThreads` and `CloudThreadGit.shared()` compare the full place, so cloud commits only take their own thread's changes.

### 1. One switch (small)

- Host setting `cloud: {enabled, provider: 'daytona' | 'managed', apiUrl?, hasKey, hasGitToken}`, migrated from `daytona`. Inputs and error text stop naming Daytona.
- `CloudThreads.available` = `enabled && provider configured`.
- `Workspace.cloud: 'off' | 'needs-provider' | 'needs-setup' | 'ready'` (per project for `needs-setup`), broadcast with the workspace.
- Renderer reads only that value: delete `CLOUD_COMING_SOON` and the tooltip branches, restore `MachineSwitch` and a working placement switch, hide Settings → Cloud while `off`. If a staged rollout is wanted, the feature flag writes the host setting rather than being a second source of truth.
- A `CloudProviderRegistry` maps provider kind → factory, so a managed provider is one new entry.
- Done when: with `enabled: false` nothing cloud is visible or reachable, even with a key saved; with `enabled: true` the user goes Settings → turn on → key → "Cloud isn't set up" → setup thread.

### 2. One place, one workspace (largest)

- `placeOf()` returns `{projectId, worktreeId, placement}`; `runtime()` takes a `Place`, never `(projectId, null)`.
- `ThreadWorkspace {place, sandbox, git: GitHost, folders, capabilities}` built by one factory. File handlers, search, open-file, skills, design theme, export, memory staleness and terminals take it. `LocalSandbox` gains the `stat`/`readDir`/search that `CloudSandbox` already has, so the `findInCloud` twins go away.
- Rewrite `thread-commit.ts` over `GitHost` and delete `CloudGit` / `CloudThreadGit`: one changes bar with discard and branch log on both.
- Tool context gets the place's `capabilities`; tools declare what they need. Replaces `instanceof CloudSandbox` and the placement checks in `composition/tools.ts`.
- Renderer: `canUseHere(place, capability)` next to `local()`, used for terminal, browser, reveal in Finder and attachments.

### 3. Paths the agent sees live where the agent runs (small–medium)

- Attachments, spilled tool output and job logs are copied into the sandbox, or `read_file` routes tool-output paths to the host. Pick one rule and apply it everywhere.
- Skills for a cloud thread are read from the machine's `.agents/skills`; skill scripts and state folders are put in the machine.

### 4. Command parity in the cloud sandbox (medium)

- `CloudProvider` gains a session API (start, poll logs, kill); `CloudSandbox.exec` streams `onChunk`, honours `signal` and supports background jobs.
- Optional, user-approved git credential helper for the agent's own commands in the machine.

### 5. Services by place (medium)

- MCP servers declare `local` or `remote`. A place without the `stdio-mcp` capability gets remote servers only; the cloud host refuses to add stdio servers.
- MCP OAuth takes a configurable redirect URL so a server host can finish sign-in.
- The browser tool rewrites `localhost:PORT` on a cloud thread to `provider.previewUrl`.

### 6. Machine record and lifecycle (medium)

- `CloudMachine {provider, account, boxId, snapshotId, remote, owner}` replaces `project.cloud.boxId`, keyed by repository remote so another host can find it.
- `CloudProvider` gains `list` (by label) and `snapshot`; a sweep on start finds boxes with our labels and no record.
- Idle-stop minutes and max running machines as settings; `stopAll()` on quit.
- A `SecretSource` interface; local files is the first implementation. The server gets one that works without a laptop folder.

### 7. Guardrails (small, runs alongside 2)

- A contract suite: the same read/edit/exec/git/commit scenarios against `LocalSandbox` and `CloudSandbox(localBoxes)`.
- `localBoxes` rooted in a folder the host process can't read (or an `fs` spy that fails on box paths), with the laptop checkout made read-only during cloud tests.
- A lint rule banning `node:fs` and `child_process` in `packages/host` outside stores, `git-host.ts` and the sandbox.
- `cloud-live.test.ts` runs nightly in CI with a real key.

### Later, before a server ships

Enforce `owner` as a lease, rate-limit and scope pairing, TLS, desktop keys through `safeStorage`, automations handed to the cloud host.

## Cost

Steps 0 and 1 are a few days and make the switch safe and real. Step 2 is the bulk (one to two weeks), mostly moving callers onto `ThreadWorkspace` and merging the two changes-bar implementations; it also removes code. Steps 3–6 are each a few days and independent once 2 lands. Step 7 should land with 2, since it's what keeps 2 honest.

## Open

- Managed provider: does "enable cloud" mean signing in to an n8n-hosted provider, bringing your own Daytona key, or both? Step 1 leaves room for both; the onboarding copy depends on it.
- Should spilled tool output live in the machine or stay on the host with `read_file` routing to it?
- Cost limits: default idle-stop time and max running machines.
