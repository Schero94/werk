# Central data: plan

Replanned Nov 23, 2026, after Phases 0–3 shipped in desktop 0.1.33. The detailed write-ups of those phases are in this file's git history.

## Why

A phone can't run the agent and isn't always online, so a mobile app needs a service that holds the user's data and keeps working while the phone sleeps. People who don't want the cloud must still have a full product on their own computer. So the app needs to run in three ways, and to move between them without losing anything.

## The three modes

1. **Local only** (the default): data on this computer, threads run on this computer. Works end to end with no cloud, no sign-in and no sandboxes.
2. **Local data, cloud sandboxes** (exists, flag `cloud`): data on this computer; each thread runs on this computer or in a cloud sandbox. The laptop drives the cloud sandbox, so the thread stops when the laptop sleeps.
3. **Cloud data** (new, flag `account`): data in the user's account; each thread runs on this computer or in a cloud sandbox. Threads in cloud sandboxes are driven by the cloud host and keep going with the laptop closed. This is what the phone and web use.

Where data lives and where a thread runs stay separate settings. Which sandbox a thread uses stays a per-thread choice, as today. A user can move from mode 1 or 2 to mode 3 and back again at any time.

## Where we are

Shipped in 0.1.33 (Nov 22), with `server` on by default:

- **A local server.** The host runs in its own Electron utility process. The window talks to it over a `MessagePort` (nothing listens on the network), and main keeps only what needs Electron: windows, the browser, dialogs, the image codec and the updater. If the server crashes, it restarts with backoff, and a turn that was in flight ends as "Turn interrupted" with Continue.
- **Postgres on desktop.** The server keeps its data in PGlite inside the data folder (`database/pg`), using the same SQL migrations Cloud SQL will use. The first launch copies the files in (about 16 s for 3.2 GB of data, with a "Moving your data" screen) and leaves them untouched. If an older version changes the files later, the next launch notices, sets the stale database aside (`pg-set-aside`) and copies again. Turning `server` off copies the database back to files.
- **Storage behind interfaces.** `Storage` (`packages/host/src/data/storage.ts`) has four parts: workspace records with `rev`, thread logs, documents and entry logs. File, memory and Postgres backends pass one contract suite. `no-fs.test.ts` stops host code from reaching the disk directly.
- **Ready for more than one computer.** A project is known by its git remote, and its folder on each computer is a host binding. Each thread records which host owns it, and other hosts can't write to it. Remote MCP servers are account documents; command servers stay on the computer. Drafts and view state live in the host.
- **A contract the cloud can use.** A version handshake (API version 2), binary-safe JSON encoding, workspace deltas with cursors, and session events batched per frame. The web build's HTTP path works again.
- **One writer per folder.** `host.lock` stops a second copy, and dev refuses to take over stable's folder while stable is running.

How it compares with files, on a copy of a real data folder (497 threads, the largest 14.5 MB):

|                         | files  | database   |
| ----------------------- | ------ | ---------- |
| start the database      | –      | 136 ms     |
| list threads            | 0.2 ms | 5 ms       |
| open the largest thread | 31 ms  | 98 ms      |
| open it again           | 29 ms  | 17 ms      |
| save a step             | 4 ms   | 0.2 ms     |
| end of a turn           | 95 ms  | 70 ms      |
| server memory           | 333 MB | 580–660 MB |

The extra memory is accepted as the cost of running like the cloud (decided Nov 22).

## What we learned that changes the plan

- **The local server is live for every user.** Making the shipped path safe now comes before cloud work. If the first copy fails today (a full disk, or a file it can't read), the user is stuck on "Moving your data" with no message and no way out. The answer is to make that path reliable and its failures clear, not to keep a second way of running.
- **The stores assume one writer.** The read caches in `PgThreadLog` and `PgDocuments` and the in-memory copies in the other stores are only correct because the lock makes the server the only writer. In the cloud, several instances serve one account, so every cached copy has to check that it's still current.
- **Storage is synchronous.** PGlite's `execProtocolRawSync` let Phase 3 keep the stores sync. Cloud SQL can't work that way. The decision is to wait everywhere: storage becomes async, and any cloud instance can serve any request.
- **A laptop can't check the cloud on every request.** Checking a store's revision costs well under a millisecond in a cloud instance next to Cloud SQL, but 50–150 ms from a laptop. So the laptop has to be told about changes rather than ask for them (see Stage 3).
- **Bots replaced automations.** Bot routines run on a schedule. In mode 3, a routine has to run in the cloud host if the user expects it to fire with the laptop closed. Nothing sends "thread finished" notifications since the switch to bots.
- **Memory, bots and MCP pushes say "fetch again".** That's fine locally. On a phone's connection, each needless refetch costs real time.

## Decided

- **Three modes**, with free switching between local and cloud data in both directions. There's no live sync: at any time one side is the copy in use.
- **Postgres everywhere**: Cloud SQL in the cloud, PGlite on desktop, one set of migrations. Migrations follow add-first, remove-later, so an older server can run against a newer schema.
- **Wait everywhere.** Storage becomes async. Stores keep their in-memory copy and make sure it's current once per request, so getters, views and the sync callbacks into core stay sync.
- **Keys follow the account** in mode 3. They're encrypted with Cloud KMS and used only through a broker in the cloud host. In modes 1 and 2, keys stay on the computer.
- **One backend per mode, no fallbacks** (decided Nov 23). A computer in mode 1 or 2 uses its local Postgres; a computer in mode 3 uses the cloud. The app never drops to files, or from the cloud to local, because something failed. A failure shows what went wrong and how to retry; it doesn't switch where the data lives. Switching modes is only ever something the user does.
- **Files are an import format, not a backend.** They're read once, on the first launch of a release with Postgres, and never written again. The `server` flag, the copy back to files and the in-process host on files go away.
- **Downgrades are accepted.** An older version installed over a newer one sees the files as they were at the upgrade.
- **Flags:** `cloud` (cloud sandboxes) and `account` (cloud data) are off by default. Everything new stays behind `account` until it graduates.

## Plan

Stage 1 makes the shipped release safe. Stages 2–4 need no GCP access: they run against Postgres, a GCS emulator and the Identity Platform (Firebase Auth) emulator in Docker.

### Stage 1: Make the local server safe (about 1.5 weeks, now)

- **Make the first copy reliable.** Before copying, check free disk space against the folder's size plus a margin, and refuse with a clear message if it won't fit. A conversation or document that can't be read is set aside and listed after the copy, instead of failing the whole copy. The copy runs in one transaction and never changes the files, so a failed copy starts over cleanly next launch.
- **A clear screen when the server can't start.** After two failed starts, main stops restarting and shows what failed (from `startup.log`), with Try again, Show data folder and Send report (to Sentry, with the log). The window never sits on "Moving your data" with no way out, and it never starts on files instead.
- **Remove the files path** (about 2 days): delete the `server` flag, the in-process host, the copy back to files and the file backends' write paths. The file readers stay only for the import, and tests use the memory and PGlite backends.
- **Upgrade from old releases.** Launch the packaged build on data folders from two or three old releases (from before bots, and from before settings v4). Check that projects, threads, keys, bots and memory come through.
- **Power loss.** Measure whether PGlite syncs each commit to disk. If it doesn't, decide whether a lost last step is acceptable or needs an explicit sync at turn end.
- **A day of use.** Watch the server's memory and the size of `database/pg` over a day of real work. Look for growth that doesn't stop.
- **Watch 0.1.33.** Check Sentry and `startup.log` reports for server starts that fail or copy-ins that take too long.

### Stage 2: Async storage (about 2.5–3 weeks)

- **2a. Async primitives** (about 1 week): `SyncSql` becomes `Sql`, with a PGlite driver and a `pg` driver. `DocumentStore`, `EntryLog`, `ThreadLog` and `DataBackend` become async, and the file backends wrap their sync calls. No behaviour change.
- **2b. Async stores and threads** (about 1.5 weeks):
  - Stores that hold data in memory get `ensureFresh()`, called once per request. The `Freshness` source checks the store's revision in a cloud instance and listens for change notices on a laptop.
  - Writes pass the `rev` they read. On a mismatch, they reload and retry, or fail with a conflict.
  - `ThreadRegistry` becomes async (about 250 call sites, most of them mechanical).
  - Journal steps are queued in order and flushed before the next step and at turn end.
  - A lease row with an expiry replaces the pid-based `writtenElsewhere`.
  - Selection becomes per device. The change-feed epoch comes from a database sequence.
  - The caches stop assuming one writer and check versions instead.
- **2c. Change notices** (about 1 day): memory, bots and MCP pushes say what changed (a memory scope, a bot, a server), so screens showing something else skip the refetch.
- **2d. Real Postgres in CI** (about 3 days): the contract suite runs on PGlite and on Postgres in Docker. It includes the cases one process can't produce: two hosts, `rev` conflicts, and a lease that expires and is taken over.

### Stage 3: Cloud data, end to end on one machine (about 2 weeks)

- **The cloud host:** `apps/server` on Postgres, with a blob store that GCS can back and sign-in through the emulator. Every query is scoped by `accountId`, with row-level security as a backstop.
- **The laptop in mode 3:**
  - The local server uses a `remoteStorage` backend that reads and writes through the cloud API, never Cloud SQL directly.
  - It keeps its in-memory copies current from the account's change feed (server-sent events), so a request makes no round trip unless something changed.
  - It runs local threads and holds their leases.
- **Cloud-sandbox threads in mode 3** are driven by the cloud host, so they keep going with the laptop closed.
- **Bots in mode 3:** routines for bots whose threads run in cloud sandboxes are scheduled by the cloud host. Routines for local threads are scheduled by the laptop that holds the lease, and are skipped (and shown as skipped) while it's offline.
- **Messages to local threads.** A message sent from the phone or web to a thread that runs on a laptop is queued in the account. The laptop picks it up when it's online. Until then, the thread shows "runs on <laptop>, offline".
- **Checked with `verify-loop`:** all three modes, and mode 3 with both kinds of sandbox.

### Stage 4: Switching both ways (about 4 days)

- Switching up copies this computer's data into the account, and switching down copies the account onto this computer. Either way, the side being left is kept as it was.
- If both sides changed since the last switch, records merge by `rev` and `updatedAt`, and the newest wins. A thread with new turns on both sides becomes two threads, so no turn is lost.
- Switching uses the same `copyStorage` and the same "Moving your data" screen as the first import. It's tested in both directions, including the merge.
- A switch that fails leaves the user in the mode they were in, with the message and Try again. It never lands them half in each.

### Stage 5: GCP, broker and gateway (about 2 weeks, needs access)

- **5a. GCP** (about 1 week): Cloud Run, Cloud SQL, GCS, KMS, Identity Platform and Secret Manager, in `europe-west1`, as Terraform in the repo. Set up a budget alert first.
- **5b. Broker and gateway** (about 1 week): host code never reads a raw key. It asks the broker for a model client, an MCP transport or a git credential, and model and remote MCP calls from laptop threads go through the cloud gateway. OAuth refresh happens only in the cloud host, one request at a time, so two refreshes can't sign the user out. MCP sign-in gets a hosted callback.

### Stage 6: Web, then phone

- **6a. The web build on the cloud** (about 1 week): the first client that isn't the desktop app. It proves the contract, sign-in and the change feed before any phone work.
- **6b. Phone** (several weeks, with its own plan). It needs an Apple Developer account (app id and push key), the Google Play Console, and a domain for the API.

## Cost

| stage | what                                              | time                | needs                               |
| ----- | ------------------------------------------------- | ------------------- | ----------------------------------- |
| 1     | make the local server safe, remove the files path | ~1.5 weeks          | nothing                             |
| 2     | async storage                                     | ~2.5–3 weeks        | nothing                             |
| 3     | cloud data on one machine                         | ~2 weeks            | Docker                              |
| 4     | switching both ways                               | ~4 days             | nothing                             |
| 5     | GCP, broker, gateway                              | ~2 weeks            | GCP project with billing            |
| 6     | web, then phone                                   | 1 week + phone plan | Apple and Google accounts, a domain |

That's about 8.5–9.5 weeks to a working cloud with web access, and phone work comes after that. Removing the files path goes first, since it leaves 2a fewer backends to make async; the rest of Stage 1 can run beside 2a. GCP access is needed by about week 7.

## Risks

- **One place holds every user's keys.** KMS encryption makes a database dump useless on its own. Only the host's service account can decrypt, and every decrypt is logged.
- **Keys copied to devices.** The broker and gateway keep keys in the cloud. A lost phone or a prompt-injected agent can use a key through the app but can't take it away.
- **Threads nobody is watching.** Threads started from the phone or by bot routines run with nobody at the laptop, so they get a conservative default approval policy.
- **Async refactor breaking things quietly.** About 250 call sites change. Each step lands on its own, with the contract suite and a `verify-loop` run on the dev build before the next one.
- **Laptop latency in mode 3.** If the change feed drops, the laptop checks the cloud on every request until it reconnects with its cursor: slower, but still correct.
- **The cloud being unreachable in mode 3.** The laptop doesn't run on its local database instead. It shows that it's offline, keeps local turns that are running going as far as they can without saving, and retries. Whether turns may continue offline at all is open.
- **Subscription logins** through a vendor CLI may not be allowed to run from a shared server. They stay host data, for local threads only.
- **Version skew.** None locally, since app and server ship together. In the cloud, the handshake and add-first migrations let older apps keep working and let a bad deploy roll back.

## Open

- In mode 3, can every thread use cloud sandboxes, or do they still need the `cloud` flag? The proposal is that signing in to an account enables them.
- Switching down while a cloud-sandbox thread is mid-turn: wait for it, or stop it?
- With two laptops, which one picks up a phone message for a laptop thread? The proposal is the one holding the lease, and otherwise the last one that ran it.
- Should bots send "thread finished" notifications again, and in mode 3, on which devices?
- Do learned skills and memory follow the account across projects, or become per project once shared?
- Someone downgrades, works in the older version, then upgrades again. Today the newer files win and the database is set aside (`pg-set-aside`). Keep that, or does the database always win once it exists?
- In mode 3 with the cloud unreachable, may a local thread keep running and save when it's back, or does it stop?
