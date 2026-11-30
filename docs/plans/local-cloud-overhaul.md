# Local vs. Cloud Overhaul: Plan & Test Checklist

## Why

Signed-in desktop currently sits in an awkward hybrid (`connectCloudStorage` + `remoteCloudProvider` in `apps/desktop/src/main/host-runtime.ts`) that hurts performance, reliability, and UX:

- **Synchronous cloud storage RPCs:** Every desktop read/write makes a synchronous HTTP round-trip (`POST /api/storage`) that re-authenticates and opens a fresh Postgres transaction, while desktop does not subscribe to cloud SSE pushes—so edits from web/mobile go stale on desktop.
- **Lossy sandbox proxy:** Desktop drives cloud sandboxes through `POST /api/cloud-provider` (`apps/server/src/account-hosts.ts`), which instantiates a fresh provider per call (discarding Daytona caches), buffers `exec` output until exit, and omits `openPty` (breaking cloud terminals on desktop).
- **Slow sandbox loops & cold starts:** Daytona installs `zsh` + `oh-my-zsh` on every fresh box (`packages/sandbox/src/cloud/daytona.ts`), streaming polls the full `/logs` endpoint every 250ms ($O(N^2)$ bandwidth), file writes take 2 round-trips, and `CloudGit.state()` runs sequentially.
- **Reliability gaps at the seams:** `thread_leases` exists in `packages/host/src/data/pg/migrations.ts` but is never enforced on turns; `AccountHosts.storageRpc` re-encrypts `auth.json` but skips `settings.json`; `CloudSandbox.prepare()` (`packages/host/src/cloud/cloud-sandbox.ts`) catches wake errors and silently creates a fresh box (stranding uncommitted work); blobs hydrate to Cloud Run `/tmp` and re-upload on idle eviction (`packages/host/src/data/blob-sync.ts`); in-memory server state blocks horizontal scaling.
- **Fragmented UX:** Desktop, web, and mobile expose three different navigation models for Local vs. Cloud, web/mobile hit read-only dead ends on local threads, and cloud threads lack `SourceControl` commit/push, `PortsPanel`, and an enabled composer `PlacementSwitch`.

## North Star & Benefits

**One local-first workspace with pluggable compute nodes:**

- **Instant, offline-capable UI:** Desktop always reads/writes its local embedded DB in `<5ms`—even when signed in—eliminating sign-in/sign-out reloads and killed terminals.
- **Cloud that feels local:** Pre-baked snapshots, speculative wake, and a multiplexed in-sandbox daemon deliver true streaming, live PTYs, fast git/file ops, and live port forwarding.
- **Zero lost work & zero split-brain:** Enforced thread leases, dirty-worktree auto-checkpointing, stateless Cloud Run, and write-through GCS blobs.
- **Effortless handoff:** One-click Local ↔ Cloud thread handoff (including uncommitted changes), full right-panel parity, and Mac-as-a-Compute-Node so web/mobile can continue local threads when your Mac is awake.

## Phased Plan

Every phase ships behind existing `featureFlags` (`packages/host/src/stores/settings-store.ts`), one seam per PR, never mixing storage/sync, sandbox transport, and UI changes in the same PR. Old paths are removed in dedicated cleanup PRs once the new path passes all gates.

### Phase 0 — Safety Net & Baselines (Before Refactoring)

1. **Seam contract tests:**
   - Extend `packages/host/test/pg-multi-host.test.ts` with a two-client race suite against real Postgres (live cross-client sync, concurrent turn lease contention, `settings.json` + `auth.json` cipher round-trip between `plainCipher` and `KeyCipher`).
   - Add a `CloudProvider` parity contract suite (mirroring `packages/host/test/storage-contract.test.ts`) covering streaming `exec`, abort signals, `openPty` write/resize, file read/write, and git status—run against `local-boxes`, mocked Daytona, and future providers.
2. **Fault-injection / chaos tests:** Using `local-boxes` + real Postgres, test transient 502/timeout during box wake (assert no new box created and dirty files preserved), server crash mid-turn / mid-blob-write, and 20s SSE disconnect + reconnect catch-up.
3. **Performance & resource baselines:** Establish repeatable budgets for CPU, memory, DB connections, request speed, and UI snappiness (see Test Checklist below) using `apps/desktop/scripts/bench-memory.cjs`, `packages/host/scripts/bench-storage.ts`, `packages/host/scripts/seed-heavy.ts`, and `apps/server/test/sync-scale.test.ts`.

### Phase 1 — Fix the Foundation

1. **Direct cloud execution:** Route desktop cloud turns, sandbox ops, and cloud PTYs directly to the cloud server instead of proxying through `remoteCloudProvider`.
2. **Enforce `thread_leases` end-to-end:** Acquire, heartbeat-renew, and release leases on every turn across desktop and cloud so two clients cannot race on the same thread.
3. **Fix data-loss & cipher bugs:**
   - Fix `CloudSandbox.prepare()` so wake failures retry and surface recovery rather than silently recreating a box.
   - Fix `AccountHosts.storageRpc` to re-encrypt `settings.json` alongside `auth.json`.
4. **Pre-baked Daytona snapshot + speculative wake:** Bake a custom Loop image (zsh, node, pnpm, uv, ripgrep, git, gh) and speculatively wake a project's box on project hover/selection or typing.
5. **Write-through, content-addressed blobs:** Stream `skills/`, `bots/`, and `themes/` blobs directly to GCS by content hash instead of hydrating/re-uploading through Cloud Run `/tmp`.
6. **Delete dead seams:** Remove unused `RemoteAccountBridge`, legacy `/api/snapshot`, and legacy per-thread `boxes` paths once replaced.

### Phase 2 — Speed & UX Parity

1. **Multiplexed in-sandbox Loop daemon:** Lightweight daemon inside each sandbox over a single persistent WebSocket providing true chunked stdout/stderr streaming, batched file/git ops, PTY multiplexing, and live port detection.
2. **Dirty-worktree auto-checkpointing:** Periodically snapshot uncommitted changes as a lightweight git bundle in GCS before sandbox sleep/5-day deletion so a recreated box transparently restores the exact dirty tree.
3. **Right-panel & composer parity:**
   - Unlock staging, committing, pushing, and branch actions in `SourceControl` for cloud threads using the cloud host's GitHub token.
   - Wire `PortsPanel` to daemon-detected ports with authenticated previews.
   - Fix the disabled `PlacementSwitch` in `apps/desktop/src/renderer/src/features/composer/workspace-line.tsx` and unify Local/Cloud navigation across desktop, web, and mobile.
4. **One-click Local ↔ Cloud thread handoff:** Build on `packages/host/src/cloud/cloud-move.ts` to move an active thread plus uncommitted diffs between Mac and Cloud in-place.
5. **Calm, honest status:** Subtle SSE offline/reconnecting indicator and real sandbox lifecycle phases (`Waking → Syncing → Ready`).

### Phase 3 — Local-First Sync & Mac-as-a-Node

1. **Local-first delta-sync:** Keep desktop's local embedded DB as the hot read/write store when signed in; replace `/api/storage` and `/api/sync/*` with a single cursor-based bidirectional delta-sync stream backed by Postgres `LISTEN/NOTIFY`.
   - Roll out in **shadow mode** first (periodic checksum/diff between local DB and Cloud SQL, logging divergence loudly) before switching reads over.
2. **Stateless Cloud Run:** Move `PreviewTickets`, OAuth callback state, and workspace event fanout out of in-process memory into Postgres so Cloud Run can scale horizontally without dropping sessions.
3. **Mac as a Local Compute Node:** Register awake desktop instances with the cloud server over an outbound WebSocket so web/mobile can continue local threads directly (`On MacBook Pro`), or fall back to **"Fork to Cloud"** from the last pushed/checkpointed commit when asleep.

---

## Regression Prevention & Release Test Checklist

Every phase and release PR must pass the applicable items below across **all three topologies**:

1. **Local-only** (signed-out desktop + local embedded DB)
2. **Cloud + `local-boxes`** (signed-in desktop & web + local `apps/server` + Postgres + Docker `local-boxes`)
3. **Cloud + Daytona** (signed-in desktop & web + Cloud Run / staging server + Postgres + Daytona)

### 1. Functional, Seam & Chaos Gates

- [ ] **CI baseline:** `pnpm lint`, `pnpm boundaries`, `pnpm turbo run typecheck test build`, and real-Postgres CI (`storage-contract.test.ts`, `pg-multi-host.test.ts`, `apps/server` tests).
- [ ] **Two-client seam tests:** Web write appears on desktop without reload; simultaneous turn attempts respect `thread_leases`; `settings.json` and `auth.json` round-trip cleanly across `plainCipher` and `KeyCipher`.
- [ ] **Provider parity contract:** Identical suite passes on `local-boxes`, Daytona, and in-sandbox daemon (streaming exec, abort, `openPty` read/write/resize, file I/O, git status/diff).
- [ ] **Fault-injection / chaos:**
  - [ ] Transient 502 / timeout on sandbox wake does **not** create a new box or lose uncommitted files.
  - [ ] Process kill mid-turn or mid-blob-write recovers cleanly with zero lost messages/attachments.
  - [ ] 20s SSE disconnect reconnects automatically, shows honest status, and catches up with zero duplicate events.
- [ ] **3-topology E2E smoke matrix** (`loopctl` / `verify-loop` + local server + `local-boxes`, plus Daytona staging check):
  - [ ] Signed-out desktop: create thread, edit file, run command, open terminal.
  - [ ] Signed-in desktop + cloud: run local thread, run cloud thread (streaming + cloud terminal + git diff/commit), sign out and back in without losing state.
  - [ ] Web client + cloud: view/continue cloud thread, confirm live updates from desktop.
- [ ] **Shadow / canary validation (Phase 3):** Checksum/diff between local DB and Cloud SQL shows zero divergence under dogfooding before flipping reads to local-first.

### 2. CPU & Event-Loop Health (All 3 Topologies)

- [ ] **Idle CPU:** Desktop (main + renderer + local server/DB worker) and cloud server stay `< 1%` CPU when idle (catches runaway polling loops, file-watcher storms, or SSE reconnect loops).
- [ ] **Active-turn event-loop lag:** `monitorEventLoopDelay` p99 stays `< 50ms` on desktop main, local server, and cloud server during heavy tool output streaming and sync bursts so UI IPC and HTTP requests never stall.
- [ ] **Sandbox CPU overhead:** In-sandbox daemon idle CPU `< 0.5%` and does not starve user build/test commands on `daytona-small` / `local-boxes`.

### 3. Memory & Leak Detection (All 3 Topologies)

- [ ] **Per-process RSS & heap ceilings:** Run `apps/desktop/scripts/bench-memory.cjs` across 20+ heavy threads and assert steady-state RSS/heap stay within budget for Electron main, renderer, local DB worker, cloud server, and sandbox daemon.
- [ ] **No monotonic leaks:** Repeatedly open/close threads, run multi-step turns with large tool outputs, open/close terminals, and cycle sandbox sleep/wake; verify post-GC heap returns to baseline.
- [ ] **Stream & buffer bounds:** Large command output, file reads, and blob uploads stream with bounded memory (no full-file or full-log buffering in Node heap).

### 4. DB Connection Management (Postgres & Local Embedded DB)

> Note: Desktop currently uses **PGlite** (Postgres WASM in a worker thread, `packages/host/src/data/pg/sql.ts`), while cloud uses `pg.Pool` (`packages/host/src/data/pg/server-sql.ts`). Both are covered below, alongside SQLite invariants if SQLite is introduced locally.

- [ ] **Postgres (`SharedPgPool` in `packages/host/src/data/pg/server-sql.ts`):**
  - [ ] Under concurrent multi-account load, `pool.totalCount <= max` (default `15`) and `pool.waitingCount` drains cleanly to `0`.
  - [ ] Zero leaked connections on query errors, statement timeouts (`60s`), or client-aborted HTTP/SSE requests.
  - [ ] `SET LOCAL app.account_id` never bleeds across pooled checkouts (RLS tenant isolation verified under concurrent requests).
  - [ ] Connection recycling (`MAX_USES = 7500`) and pool error handling recover cleanly from transient DB restarts without crashing the server.
  - [ ] Capacity math verified before deploy: `Cloud Run max_instances × pool_max < Cloud SQL max_connections` (leaving headroom for migrations/admin).
- [ ] **Local embedded DB (PGlite worker today; SQLite if adopted):**
  - [ ] Single-writer queue stays bounded under concurrent read/write bursts (no worker starvation, deadlocks, or `SQLITE_BUSY` errors).
  - [ ] Clean shutdown releases worker threads / file locks / descriptors (no orphaned lock files or zombie workers).
  - [ ] Crash mid-write / mid-journal-append recovers cleanly on restart (WAL/checkpoint integrity, no corrupted DB).
  - [ ] Vacuum / WAL growth stays bounded over long sessions.

### 5. Request & Sandbox Speed — p50 / p95 / p99 (All 3 Topologies)

Run against a seeded heavy dataset (`packages/host/scripts/seed-heavy.ts`, `packages/host/scripts/bench-storage.ts`, `apps/server/test/sync-scale.test.ts`):

- [ ] **Storage ops:** Track and gate p50/p95/p99 for `openStorage`, `list threads`, `list projects`, `open largest thread`, `step save` (journal append), and `end of turn save`.
- [ ] **Sync & API latency:** Track and gate `/api/sync/*` (and future delta-sync), auth/session checks, SSE first-byte latency, and 1,000-thread sync + multi-MB blob throughput.
- [ ] **Sandbox latency (`local-boxes` & Daytona):** Track and gate cold-box create, stopped-box wake, warm `exec` round-trip, streaming first-byte, file read/write, and `git status` / `git diff`.

### 6. Application Snappiness / Perceived Latency (All 3 Topologies)

- [ ] **Cold launch to interactive:** Measure desktop startup to usable composer/sidebar (warm cache and cold cache).
- [ ] **Thread switching:** Time from clicking a thread in the sidebar to first paint of transcript (`< 100ms` local, no layout jump or blank flash).
- [ ] **Streaming & scrolling smoothness:** Zero renderer long tasks `> 50ms` and steady frame rate while tokens, tool outputs, and diffs stream live.
- [ ] **Turn & terminal responsiveness:** Time-to-first-token overhead added by host/proxy, and interactive terminal keystroke-to-echo latency on local PTY, `local-boxes` PTY, and Daytona PTY.

---

## Cost & Sequencing Notes

- **Highest risk:** Phase 3 delta-sync (data consistency across offline/online edits) — mitigated by keeping Phase 0–2 independent and running Phase 3 in shadow mode first.
- **Highest immediate ROI:** Phase 0 seam/perf baselines + Phase 1 (direct cloud execution, `thread_leases`, custom Daytona snapshot, wake-error fix, `settings.json` cipher fix).
- **CI cost:** `local-boxes` + Postgres 17 service container covers almost all seam, chaos, DB-pool, and perf gates in CI at zero Daytona cost; Daytona-specific checks run on staging/release.
