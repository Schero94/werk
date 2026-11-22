# Central data: plan

Get the app ready for its data to live in one central cloud service on GCP, which desktop, the web build and a later mobile app all use. On the way there, the desktop app moves to the same shape it will have then: a local server process that owns the data, with the window as one of its clients. Everything new sits behind feature flags; with them off, the app behaves exactly as today.

Builds on [remote-ready](./remote-ready.md), [remote-access](./remote-access.md) and [cloud-ready](./cloud-ready.md). Those make a thread able to _run_ somewhere else; this one makes the data able to _live_ somewhere else. Findings come from an audit of `feat/cloud-version` and a PGlite spike on Nov 22, 2026.

## Why

A phone can't run the agent and isn't always online, so a mobile app needs a service that holds the user's data and keeps working while the phone sleeps. Today the app is far from that shape:

- **The host lives inside Electron's main process.** The window, the browser tool, terminals and every thread share one process; a hang or crash in one takes down the rest. The renderer reaches the host over Electron IPC only, so the HTTP path the web build uses (`apps/desktop/src/renderer/src/lib/remote-host.ts`) is rarely exercised, and parts of it are broken: attachments and staged files are sent as `Uint8Array` (`packages/protocol/src/host-api/inputs.ts:109`, `ipc.ts:269,278`), which don't survive JSON.
- **There is no storage layer.** About 50 host modules call `node:fs` directly. Only long-term memory (`MemoryStore`, `packages/protocol/src/long-term-memory.ts:339`) and MCP secrets sit behind an interface.
- **Data is file-shaped, not record-shaped.** `workspace.json` holds every project and thread and is rewritten whole at each turn start and end; `threads/<id>.json` is rewritten whole at turn end and grows to MBs. The only conflict check is file mtimes (`packages/host/src/stores/file-version.ts`).
- **There are no users**, only a `hostId`. Records hold this computer's paths (project folders, worktrees, attachment paths inside events, stdio MCP `cwd`s).
- **Pushes are uneven.** Thread events are deltas with a `seq`, but `workspaceChanged` and `settingsChanged` send everything and `memoryChanged`, `mcpChanged` and `automationsChanged` send nothing. Some state that matters lives only in renderer `localStorage` (drafts, place views, machine side).
- **Secrets are stored unencrypted** on desktop (`plainCipher`, `apps/desktop/src/main/electron-env.ts:149`).
- **Nothing stops two copies of the app** using one data folder (no single-instance lock).

## What it gets us

- Desktop runs the same server, contract and database engine the cloud will. The cloud step becomes "point the same storage interfaces at Cloud SQL and GCS, put the server on Cloud Run", not a rewrite.
- A crash in the host no longer closes the window, and a busy host no longer freezes it.
- A mobile or web client needs only the existing `HostApi` contract plus cursors.
- Desktop users get, along the way: no lost writes, smaller writes for long threads, drafts that survive reloads, encrypted keys, and a fix for attachments from the web build.

## Decided

- **Cloud only, later.** Once cloud ships, records live only in the central store. Desktop is a client, and a runner for local threads. No sync and no offline mode.
- **Postgres.** Cloud SQL in the cloud; PGlite (Postgres compiled to WebAssembly, embedded) on desktop, so both share one backend and one set of SQL migrations.
- **Keys follow the account.** Model API keys, MCP OAuth tokens and git tokens are account data, used only through a broker (Phase 4).
- **A local server now**, shipped inside the desktop app at the same version, so there's no version skew locally.
- **Behind feature flags.** Each phase that changes behaviour has its own flag; refactors that don't change behaviour need none.

## Target shape

- **Today:** Electron main runs the host and its JSON files; the window talks to it over IPC.
- **After Phase 3:** Electron main keeps only what needs Electron (windows, browser, dialogs, updater) and bridges to a local server process that runs the host with PGlite and blob files. The window talks to the server directly over a `MessagePort`.
- **After Phase 4:** `apps/server` on Cloud Run with Cloud SQL, GCS, KMS and Identity Platform holds the records. The window, web and phone talk to it over HTTPS and server-sent events. The local server remains as the runner for local threads.

## Feature flags

Flags already live in host settings (`FeatureFlagId` in `packages/protocol/src/settings.ts:133`), and the dev build turns all of them on (`electron-env.ts:155`). Three flags, each requiring the one before:

- **`server`**: run the host in the local server process instead of in Electron main.
- **`database`**: store records in PGlite instead of JSON files. Requires `server`: PGlite runs on the thread that calls it, and running queries on Electron's main thread would freeze the window.
- **`cloud`** (exists): cloud machines today; later the central store.

Main has to know `server` before it starts the host, so it reads the flag from `settings.json` at launch. Changing `server` or `database` in Settings → Feature flags says "Restart to apply" and applies on the next launch, never mid-session.

With all flags off, Electron main builds the host in-process exactly as `apps/desktop/src/main/index.ts:122` does today. That path stays until the flags graduate, and both run in CI.

## Phases

Each phase ends with `pnpm check` green, and with its flag off the app behaves as before.

### Phase 0: Groundwork (no flag, a few days)

- **One copy of the app per data folder** (done). A `host.lock` file in the data folder names the process holding it (`packages/host/src/data-lock.ts`), so the same lock works from Electron main, a utility process and the server; a lock left by a dead process, or from before a restart, is taken over. A second copy shows "n8n Loop is already open" and quits. The spike showed two processes can open the same PGlite folder and both write without any error; the same is true of today's JSON files. This lock is what makes one writer a rule instead of luck.
- **Dev has its own data, and takes over stable's only by hand** (done). Dev starts on its own folder (`n8n Loop Dev`), or a saved or fresh database picked from the DEV menu. "Stable app's data (this session)" in that menu switches dev onto stable's folder, which works only while the stable app is closed (the lock refuses otherwise) and is never remembered: the next launch is back on dev's own (`apps/desktop/src/main/dev-data.ts`). Nothing is copied, so dev never archives a thread or deletes a worktree of stable's by itself. In Phase 3 the same switch points at stable's database.
- **Binary-safe contract.** Encode `Uint8Array` arguments for JSON transports (base64 with a type tag, decoded before the schema runs), and add a JSON round-trip case to the memory-transport tests (`packages/host/src/memory/memory-transport.ts`). This fixes attachments from the web build today.
- **Contract version.** The first message from a client carries the `HostApi` version and the host answers with its own, refusing clients that are too old with "update the app". There is none today. It costs nothing locally and is what the cloud will rely on.
- `server` and `database` join `FeatureFlagId` in the phases that first read them, so no switch in Settings does nothing.

### Phase 1: Local server (flag `server`, about two weeks)

The host already has no Electron imports (`packages/host/test/no-electron.test.ts`), and `HostEnv` (`packages/host/src/env.ts`) is the one seam to Electron. What's left is the places where main and the host touch directly.

**1a. Cut the direct ties (no flag; done in-process first, so each change is safe on its own)** (done)

- **Image codec is async** (done). `ImageCodec.downscale` and `dataUrl` return promises. Sending a message prepares its attachments first (`prepareAttachment`), then does the synchronous work, so the message still lands in the thread it was sent to if the user switches meanwhile. (Automations, which copied their files the same way, have since been replaced by bots.)
- **The event batcher is in the host** (done): `subscribeBatched` (`packages/host/src/event-batcher.ts`), one per client. The window uses it with the open-thread filter; the HTTP stream (`apps/server/src/http.ts`) uses it without, since each device may show a different thread, and now sends a frame of events per message instead of one per token.
- **Focus and notification clicks are pushed** (done). `DesktopShell.isFocused()` is gone: main calls `context.windowFocus(bool)` on every change, and tells each new host the current state when it starts. `notify` takes a thread id instead of a callback; main calls `context.notificationClicked(id)`.
- **Staged previews live in a folder** (done). `PreviewStage` writes pages and files about to be sent to `<data>/staged/` instead of a map in the host's memory, so main's protocol handler serves them without asking the host. It keeps the last 30 and is emptied when a host starts. Thumbnails stay in main.
- **Terminals and tabs stay in main** (done). The only host state they read was a checkout's folders; that is now `context.placeFolders(place)`, called asynchronously. `closePlace` and `closeProject` (`LocalPlaces`) become messages from the server in 1b.
- **Left for 1b:** the quit dialog's running-job count (`index.ts`, `before-quit`) still reads the host synchronously; it becomes an async call once `before-quit` is held. (Done in 1b: `runningJobs()` asks the server, and answers 0 after 1 s.)

**1b. The server process** (done; evidence in `.n8n-loop/evidence/phase1b/`)

Checked with `server` on in the dev build: a turn, an image attachment, the browser tool, a terminal tab, a preview page, killing the server idle and mid-turn, quitting mid-turn, and the flag turned off on the same data. Not yet driven by hand: a notification click, and the quit dialog with a background command running.

- A new electron-vite entry `apps/desktop/src/server/index.ts` builds the host with a `serverEnv`. It is started with Electron's `utilityProcess`, which is Electron's own Node: no extra runtime ships, and the app grows only by the bundle.
- **Bridge to main.** The `desktop` part of `HostEnv` (dialogs, open in Finder, open external, notifications, the built-in browser tool, inspect page, image codec) becomes async calls over the utility process's `MessagePort`. Structured clone carries `Buffer` screenshots as they are. Main keeps only what needs Electron: windows, the browser, dialogs, `safeStorage`, `nativeImage`, the updater, find.
- **Window to server over a `MessagePort`, not a TCP port.** Main creates a `MessageChannelMain`, hands one end to the server and the other to the renderer's preload. Calls and pushes go straight between them, with structured clone and no JSON. This gives the process split with nothing listening on the network: no port for other programs or web pages to reach, no token to keep. It's the same `HostApi` contract with the same `local` capabilities; only the transport adapter differs, and `remote-host.ts` remains the HTTP adapter for the web build and the cloud. The server can also open its HTTP listener (`apps/server/src/http.ts`), off by default, for `loopctl` and tests.
- **Lifecycle.**
  - Start: main launches the server and opens the window in parallel. The renderer's client queues calls until the port arrives.
  - Shell path: the login shell's `PATH` (`index.ts:75`) is passed to the server when it starts, and again if it changes.
  - Crash: main restarts the server with backoff and hands the window a new port. The renderer catches up with `threadEventsSince` and the workspace fetch it already does on reconnect. Turns in flight recover from their journal as they do after an app crash today (`thread-recovery.ts`).
  - Quit and update: main asks the server to `dispose(QUIT_SNAPSHOT_MS)` and kills it after 8 s, as `index.ts:163-172` does today. The updater waits for the same.
  - Dev data-folder switch: restart the server on the new folder.

**Done when:** with `server` on, a `verify-loop` run covers sending a message with an image attachment, the browser tool, a terminal tab, a preview page, a notification click, quitting mid-turn, and killing the server mid-turn. All of them end as they do with the flag off. The memory-transport suite runs against both the in-process and the server builds.

### Phase 2: Storage behind interfaces (no flag, about three weeks, can overlap Phase 1)

A refactor with no behaviour change, so it needs no flag. Every step keeps the JSON files as they are.

- **Classes.** Each piece of data is _account_ (follows the user), _thread_ (belongs to a thread) or _host_ (only means something on this computer: worktree paths, caches, browser profile, shell path, stdio MCP servers). A `data-classes.ts` table lists every persisted thing with its class and target: row, event or blob. Only account and thread data ever leave the computer.
- **Repositories.** `WorkspaceRepo`, `ThreadLog` (append events, read since `seq`), `BlobStore`, `SettingsRepo`, `SecretStore` (one interface, replacing the mcp-local one), `SkillRepo`, `AutomationRepo`, `UsageLedger` and the existing `MemoryStore`. JSON files are the first backend. Callers move one domain at a time: usage first, threads last. Bots replaced automations on main, so the automations backend was dropped; `bots.json` still writes straight to the data folder and needs moving behind `Storage` before Phase 3. A lint rule bans `node:fs` in `packages/host` outside the file backend, host-class modules, git and the sandbox (this extends cloud-ready step 7).
- **Records.** Every record gets `rev` and `updatedAt`; a write passes the `rev` it read and fails on mismatch. History messages get stable ids. `ThreadLog` appends to the journal, and the folded `threads/<id>.json` becomes a cache.
- **Accounts and ownership.** Every account and thread record carries `accountId`; on desktop it's a fixed `local` until sign-in exists. `owner {hostId, since}` becomes a lease that `ThreadLog.append` enforces. `lastSyncedSeq` is dropped: cloud only means there's nothing to sync.
- **Ids, not paths.** Projects are identified by repository remote. Folder paths move to a host binding `{hostId, projectId, path}`. Events refer to attachments, spilled output and job logs by blob id. `mcp.json` splits into account-level remote servers and host-level stdio servers.
- **Changes as deltas.** Each repository emits `{kind, id, rev}` changes and answers `changesSince(cursor)`. The five "something changed" pushes carry those, and the renderer keeps a cursor per kind.
- **Renderer state that matters** (drafts, place views, machine side) moves into the host. Pure view state stays in `localStorage`.
- **Done when:** an in-memory backend passes the same repository contract suite as the file backend, a full turn runs on it in the host test, and a test finds no absolute paths in saved records outside host bindings.

### Phase 3: Local Postgres (flag `database`, one to two weeks, after Phases 1 and 2)

- **A PGlite backend** for the record repositories, in the server process only. Blobs stay files in the data folder behind `BlobStore`. Thread events go in a table keyed by `(thread_id, seq)`.
- **One query layer, two drivers.** Repositories talk to a small `Sql` interface (query, transaction) with a PGlite driver and a `pg` driver. In CI, the repository contract suite runs against both PGlite and a real Postgres container on the same major version, including a concurrency case (two writers, `rev` conflicts, serialization retries) that PGlite's single connection can't produce. Only extensions available in both PGlite and Cloud SQL may be used.
- **Plain SQL migrations**, numbered and each run in a transaction, written once for both PGlite and Cloud SQL. From the start they follow the add-first, remove-later rule (new columns are added before old ones are dropped), so an older server can still run against a newer schema. That keeps rollback possible in the cloud, and costs nothing now.
- **Turning it on and off.** Turning `database` on copies files into the database at the next launch with `copyStorage(files → pglite)`, and leaves the files as they were. Turning it off copies back with `copyStorage(pglite → files)`. The round trip is tested in both directions with no loss.
- **Known limit while it's a flag:** an older app version installed over a newer one reads the files as they were when the flag was turned on. That's acceptable for dogfooding; before `database` graduates, the release that makes it the default must keep the files readable for one version.
- **Done when:** the repository contract suite passes on PGlite. `verify-loop` with `database` on matches the file backend, including killing the server mid-turn. The on → off → on round trip leaves identical data. A benchmark on a copy of a real data folder (hundreds of threads, the largest ones in MBs) is no slower than the file backend at startup, opening the largest thread, finishing a long turn and listing threads, and the server's memory stays within an agreed budget after a day of use.

### Phase 4: Cloud (flag `cloud`, later; listed so the phases above aim at it)

- The same Postgres backend runs in `apps/server` on Cloud Run against Cloud SQL, with a GCS `BlobStore`. Identity Platform sign-in replaces device pairing. Cloud Scheduler triggers automations.
- The local server becomes a runner: for local threads it holds the lease and appends events through the cloud API. It keeps no records of its own. `copyStorage(pglite → cloud)` is the one-time move to an account.
- **Credential broker and gateway.** Secrets are encrypted with Cloud KMS (envelope encryption) and decrypted only in the cloud host. Host code never reads a raw key: it asks the broker for an authenticated model client, MCP transport or git credential. Model and remote MCP calls from local threads go through the cloud gateway, so keys never reach a laptop, phone or agent machine. Model calls already pass through middleware in `resolveModel`, which is where the broker hooks in.
- Execution stays where cloud-ready puts it: cloud threads in provider machines, local threads on the laptop.

## Risks and how the plan handles them

- **One place holds every user's keys.** Keys are encrypted with Cloud KMS, so a database dump alone is useless; only the host's service account can decrypt, and every decrypt is logged. Every query is scoped by `accountId`, with Postgres row-level security as a backstop.
- **Keys copied to every device.** The broker and gateway keep keys in the cloud host. A lost phone or a prompt-injected agent can use a key through the app but can't take it away.
- **Devices acting as the user.** Sign-in replaces the 6-digit pairing code. Sessions are short and revocable, and changing keys needs a recent sign-in. Threads started from the phone or by automations run with nobody at the laptop, so they get a conservative default approval policy.
- **Rotating OAuth refresh tokens.** Two hosts refreshing at once would sign the user out. The broker refreshes once per token, one request at a time; this works because refresh only ever happens in the cloud host.
- **OAuth redirect.** MCP sign-in returns to `localhost` today. The cloud needs a hosted callback (cloud-ready step 5), and servers that only allow `localhost` won't work until they accept it.
- **Subscription logins** through a vendor CLI may not be allowed to run from a shared server. Treat them as host data, for local threads only.
- **Local server exposure.** The window reaches the server over a `MessagePort`, so nothing listens on a TCP port by default. If the optional HTTP listener is turned on, it binds `127.0.0.1` with a per-launch token and checks `Host` and `Origin`, because the built-in browser can load pages that call `localhost`.
- **Version skew.** None locally, since app and server ship as one. In the cloud, the Phase 0 handshake plus add-first, remove-later migrations let older apps keep working and let a bad deploy roll back.

## What I checked, and what I didn't

Checked on this machine:

- **PGlite under Electron.** PGlite 0.5.17 runs under Electron 44.5.1's Node (`ELECTRON_RUN_AS_NODE`) and reports PostgreSQL 18.7.
- **Speed.** Creating a new database takes about 1 s and reopening about 80 ms. 2,000 single inserts took 0.19 s, 20,000 in one transaction 0.75 s, and reading 22,000 events of one thread 57 ms. That comfortably covers the largest threads.
- **Size.** An empty database takes 38 MB on disk, and the package adds 26 MB to the app.
- **Process crashes.** I killed the writing process with `kill -9` mid-write three times. Every acknowledged insert survived, rows stayed contiguous, and the database reopened cleanly.
- **Two openers.** Two processes opened one database folder at the same time without error. That is why the single-instance lock is in Phase 0.
- **The coupling list in Phase 1a** comes from reading `apps/desktop/src/main`, the preload, `HostEnv` and `apps/server`. The `Uint8Array` break is in the schemas.

Not checked yet; each is the first task of its phase:

- `utilityProcess` itself was not run, only Electron's Node. Still to check there: node-pty, and passing a `MessagePort` on to the renderer.
- Power loss rather than a process crash. PGlite's `fsync` behaviour wasn't measured, and the insert rates suggest commits aren't individually synced.
- PGlite with the app's real data sizes over months, and its memory use in a long-running process.

## Order and cost

- **Phase 0**, groundwork: no flag, a few days.
- **Phase 1**, local server: flag `server`, about two weeks, after 0.
- **Phase 2**, storage behind interfaces: no flag, about three weeks, after 0 and alongside 1.
- **Phase 3**, local Postgres: flag `database`, one to two weeks, after 1 and 2.
- **Phase 4**, cloud: flag `cloud`, later, after 3 and cloud-ready.

About seven to eight weeks to reach Phase 3. Phases 1 and 2 touch different code (main and transport versus stores) and can run side by side. Cloud-ready step 2 (`ThreadWorkspace`) overlaps with Phase 2's file access work and should be sequenced with it.

## Open

- Do learned skills and memory follow the account across projects as they do today, or become per project once shared?
- What default approval policy should threads started from the phone and by automations get?
- When `database` graduates, how many releases keep the JSON files as a fallback?
