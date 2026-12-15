# Central data: plan

Replanned Nov 23, 2026, after Phases 0–3 shipped in desktop 0.1.33. The detailed write-ups of those phases are in this file's git history.

## Why

A phone can't run the agent and isn't always online, so a mobile app needs a service that holds the user's data and keeps working while the phone sleeps. People who don't want the cloud must still have a full product on their own computer. So the app runs in two ways, and signing in is what moves between them, without losing anything.

## Two modes: signed out and signed in

1. **Signed out** (the default): data in local Postgres on this computer, threads run on this computer. Works end to end with no cloud, no account and no sandboxes.
2. **Signed in**: config and threads live in the user's account in the cloud. New threads run in a cloud sandbox by default, driven by the cloud host, so they keep going with the laptop closed. A thread can be set to run on this computer instead. Desktop, web and phone all show the same account.

Signing in is the only switch. Cloud sandboxes need an account, so the old middle mode (local data with cloud sandboxes, today's `cloud` flag) goes away.

- **First sign-in** uploads this computer's projects, threads and settings into the account.
- **Sign-out** copies the account down to this computer's Postgres, so work carries on signed out.
- **Code in a sandbox** comes from the project's git remote. A thread that runs in a sandbox needs local changes pushed first; the app offers to push them. A project without a remote runs its threads on this computer only.

## Where we are

Shipped in 0.1.33 (Nov 22), with `server` on by default:

- **A local server.** The host runs in its own Electron utility process. The window talks to it over a `MessagePort` (nothing listens on the network), and main keeps only what needs Electron: windows, the browser, dialogs, the image codec and the updater. If the server crashes, it restarts with backoff, and a turn that was in flight ends as "Turn interrupted" with Continue.
- **Postgres on desktop.** The server keeps its data in an embedded Postgres 17 inside the data folder (`database/pg`; PGlite until 0.1.55), using the same SQL migrations Cloud SQL will use. The first launch copies the files in (about 16 s for 3.2 GB of data, with a "Moving your data" screen) and leaves them untouched. If an older version changes the files later, the next launch notices, sets the stale database aside (`pg-set-aside`) and copies again. Turning `server` off copies the database back to files.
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
- **Bots replaced automations.** Bot routines run on a schedule. Signed in, a routine has to run in the cloud host if the user expects it to fire with the laptop closed. Nothing sends "thread finished" notifications since the switch to bots.
- **Memory, bots and MCP pushes say "fetch again".** That's fine locally. On a phone's connection, each needless refetch costs real time.

## Decided

- **Two modes, switched by signing in and out** (decided Nov 24). Signed in, threads run in a cloud sandbox by default and on this computer per thread. First sign-in uploads local data; sign-out copies the account down. There's no live sync: at any time one side is the copy in use.
- **Sandboxes get code from the git remote.** Local changes are pushed before a sandbox run; projects without a remote run locally only.
- **Postgres everywhere**: a managed Postgres in the cloud (Cloud SQL on GCP), embedded Postgres on desktop, one set of migrations. Migrations follow add-first, remove-later, so an older server can run against a newer schema.
- **Wait everywhere.** Storage becomes async. Stores keep their in-memory copy and make sure it's current once per request, so getters, views and the sync callbacks into core stay sync.
- **Keys follow the account** when signed in. They're encrypted with the cloud's KMS (Cloud KMS on GCP) and used only through a broker in the cloud host. Signed out, keys stay on the computer.
- **One backend per mode, no fallbacks** (decided Nov 23). Signed out uses local Postgres; signed in uses the cloud. The app never drops to files, or from the cloud to local, because something failed. A failure shows what went wrong and how to retry; it doesn't switch where the data lives. Switching modes is only ever something the user does.
- **Files are an import format, not a backend.** They're read once, on the first launch of a release with Postgres, and never written again. The `server` flag, the copy back to files and the in-process host on files go away.
- **Downgrades are accepted.** An older version installed over a newer one sees the files as they were at the upgrade.
- **Cloud machine settings at two levels** (decided Nov 24). Where new threads run (cloud sandbox or this computer) and the machine size are set once for the account in Settings, and each project can override them. A project left on "Use default" follows the account setting when it changes. A single thread can still be moved to this computer.
- **Daytona's own machine sizes only** (decided Nov 24): Small, Medium and Large, Medium by default. No custom resources.
- **Google sign-in only** (decided Nov 24). No passwords, no other providers. Signing in the first time creates the account, so there's no separate sign-up. The cloud host checks Google's ID token itself (plain OpenID Connect), so no cloud's identity service is involved (see Stage 3).
- **Cloud-agnostic** (decided Nov 25). GCP is the first cloud, not the only one. The cloud host is one container that needs only Postgres, an S3-compatible or GCS bucket, a KMS and a few environment variables. Everything specific to a cloud sits behind four small interfaces, and moving to Azure or AWS means writing those adapters and that cloud's Terraform, not changing the host (see "Staying cloud-agnostic").
- **Flags:** one, `account`, off by default. It shows sign-in; everything new stays behind it until it graduates. The `cloud` flag goes away, and today's cloud-sandbox code moves behind sign-in.

## Plan

Stage 1 makes the shipped release safe. Stages 2–4 need no cloud access: they run in Docker against Postgres, MinIO (an S3-compatible bucket), a local key for the KMS interface and a fake OpenID issuer for sign-in.

### Staying cloud-agnostic

The host only ever talks to standard things or to an interface of ours. Each interface has a local adapter used in Docker and tests, plus one per cloud:

| interface     | what it does                          | local (Docker, tests) | GCP                  | Azure                         | AWS                      |
| ------------- | ------------------------------------- | --------------------- | -------------------- | ----------------------------- | ------------------------ |
| `Sql`         | records, threads, documents, logs     | Postgres              | Cloud SQL            | Azure Database for PostgreSQL | RDS / Aurora Postgres    |
| `BlobStore`   | attachments and large blobs           | MinIO                 | GCS                  | Blob Storage                  | S3                       |
| `KeyWrapper`  | wraps and unwraps each account's key  | a key file            | Cloud KMS            | Key Vault                     | KMS                      |
| `Ticker`      | wakes the host for bot routines       | an in-process timer   | Cloud Scheduler      | Container Apps job            | EventBridge Scheduler    |
| (container)   | runs the cloud host                   | `docker compose`      | Cloud Run            | Container Apps                | ECS Fargate / App Runner |
| (environment) | config and the few secrets of our own | `.env`                | Secret Manager → env | Key Vault → env               | Secrets Manager → env    |

The rules that keep it that way:

- **Postgres does the coordination.** The change feed fans out between instances with `LISTEN/NOTIFY`, thread leases are rows with an expiry, and only one instance runs a routine thanks to a row lock. No Pub/Sub, Service Bus, Firestore or Redis.
- **Keys use envelope encryption.** Each account's data key is generated and used in the host and stored wrapped; the KMS only wraps and unwraps it. Moving clouds means unwrapping with the old KMS and wrapping with the new one, once per account.
- **Sign-in is OpenID Connect.** The host checks Google's ID token against Google's published keys and issues its own sessions. No Firebase or Identity Platform, so there's nothing to migrate when changing clouds.
- **The host reads its config from the environment** and never calls a cloud SDK outside the adapters. A lint rule keeps cloud SDK imports inside `packages/cloud-adapters` (or similar).
- **Scale to zero is allowed.** Nothing relies on an instance staying up: routines are driven by `Ticker` calling a signed `/tick` endpoint, and the change feed reconnects with its cursor.
- **Sandboxes are already separate.** Daytona doesn't depend on where the host runs.
- **Terraform per cloud.** `infra/gcp` first. A second cloud is a sibling folder with the same outputs (database URL, bucket, key id, host URL).

The extra cost is small because nothing cloud-specific is built yet: about 3 days in Stage 3 for the interfaces and the Docker setup, and dropping Identity Platform saves about a day in Stage 5. A second cloud later is about a week: its adapters, its Terraform and a run of the contract suite against it.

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

### Stage 3: Signed in, end to end on one machine (about 3 weeks)

- **The cloud host:** `apps/server` on Postgres, as one container, with the `BlobStore`, `KeyWrapper` and `Ticker` interfaces and their local adapters, and sign-in against a fake OpenID issuer. Every query is scoped by `accountId`, with row-level security as a backstop.
- **Sandbox threads, the default:** the cloud host drives them, so they keep going with the laptop closed. The sandbox clones the project from its remote, using the account's git credential. Before a run, the desktop checks for unpushed or uncommitted changes and offers to push them.
- **One sandbox per project:** every thread in a project shares its machine, and parallel threads work in their own cloud worktrees on it. The machine stops after 15 minutes idle (`autoStopInterval`, already set in `packages/sandbox/src/cloud/daytona.ts`) and wakes on the next command, keeping its disk.
- **Unused for 5 days, deleted:** a machine nobody has used for 5 days is deleted, disk and all. Daytona does this on its own (auto-delete, set at create and counted from when the machine stopped), so it happens with no host running. The project forgets the machine id, and the next thread clones afresh (a minute or two). Pushed work is safe; anything only on the machine is lost, so the project's cloud settings say when its machine will be deleted, and a thread that would lose unpushed changes says so when it ends.
- **Machine sizes:** Daytona's three default snapshots, so no custom resources or raised per-machine limits are needed. Today the app creates machines without a snapshot, which gives Daytona's Small; create starts passing the chosen snapshot.

  | size   | CPU | memory | disk   | Daytona snapshot | running, per hour |
  | ------ | --- | ------ | ------ | ---------------- | ----------------- |
  | Small  | 1   | 1 GiB  | 3 GiB  | `daytona-small`  | ~$0.07            |
  | Medium | 2   | 4 GiB  | 8 GiB  | `daytona-medium` | ~$0.17            |
  | Large  | 4   | 8 GiB  | 10 GiB | `daytona-large`  | ~$0.33            |

  Prices are Daytona's list price ($0.0504 per vCPU and $0.0162 per GiB of memory an hour); a stopped machine pays only for disk. Medium is the default: Small is too tight for most installs and builds. Sizes are fixed choices, not free numbers, so they map to a price and a limit later.

- **Machine settings, account and project** (about 2 days). Two settings, each at two levels:

  | setting            | account (Settings → Cloud) | project (project settings → Cloud)        |
  | ------------------ | -------------------------- | ----------------------------------------- |
  | Run new threads in | Cloud sandbox (default)    | Use default, Cloud sandbox, This computer |
  | Machine size       | Medium (default)           | Use default, Small, Medium, Large         |
  - The account setting is an account document; the project's override is a field on the project record, so both sync with the account and show the same on desktop, web and phone. "Use default" is stored as no value, so changing the account default moves every project that hasn't chosen.
  - The thread's own choice wins over the project's, and the project's over the account's. A project without a git remote shows "This computer" and can't change it.
  - A new size applies when the machine next starts. Daytona resizes a stopped machine's CPU and memory in place, and disk can only grow, so moving up is in place. Moving down replaces the machine: the project's pushed code is cloned again, and the settings say so before the change. A change to the account default that would shrink running projects' machines lists them first.
  - The project's settings show its machine's state and size, and when it will be deleted if unused.

- **Sign-in with Google** (about 2 days, plus half a day in Stage 5 for the real Google client):
  - Desktop: "Sign in" opens the system browser on our sign-in page, which returns to the app through a loopback address with PKCE, the way MCP sign-in already does (`packages/mcp/src/oauth.ts`). Google refuses sign-in inside embedded browsers, so it never happens in the app's window.
  - Web: the same page. Phone: the platform's native Google sign-in.
  - Signing in the first time creates the account, then runs the first-sign-in upload (Stage 4's copy) and switches the local server to the cloud. It's behind the `account` flag.
  - The cloud host exchanges Google's proof for its own session per device, kept encrypted on the device. Settings list the account's devices, and any of them can be signed out from another.
  - Git access is separate from sign-in. The desktop takes the user's GitHub CLI login (`gh auth token`) and keeps it in the account like any other key, replacing today's pasted `gitToken` in cloud settings. The cloud host passes it only to the git commands it runs itself, as a per-command header (as `packages/sandbox/src/cloud/cloud-sandbox.ts` does today), never into the agent's shell or the repo's config. A user without `gh` pastes a token in Settings, as today; a "Sign in to GitHub" button would need an OAuth app of our own, which n8n's org may have to approve. The phone and web never need `gh`: the login lives in the account and only the cloud host uses it, so a thread started from the phone clones and pushes with the login the desktop uploaded. The desktop re-reads `gh auth token` at launch and on sign-in and uploads it if it changed. If GitHub rejects it (revoked, or `gh auth logout`), sandbox threads stop at the clone or push with "GitHub login expired: open n8n Loop on your computer", on every device. An account that has never had a desktop signed in has no git login, so its sandbox threads can only use public repositories until a token is pasted in Settings. A GitHub App is not planned for now.
- **Our own accounts:** records are keyed by our own account id, and a table maps a login (provider and its user id, Google's `sub`) to it. The host verifies Google's ID token itself and our API accepts only our own session tokens. Adding a provider later (Apple, Microsoft) is a row type in that table, not a migration, and moving clouds doesn't touch it.
- **The laptop signed in:**
  - The local server uses a `remoteStorage` backend that reads and writes through the cloud API, never the cloud's database directly.
  - It keeps its in-memory copies current from the account's change feed (server-sent events), so a request makes no round trip unless something changed.
  - It runs the threads set to run on this computer, and holds their leases.
- **What only exists on the laptop:** the built-in browser, MCP servers that run as a command, and subscription logins through a vendor CLI. Sandbox threads don't get them; the thread's tool list says so, and the run-on-this-computer choice is how to get them.
- **Terminal on every machine** (about 5 days): a terminal tab opens a shell where the thread's code is, this computer or the project's cloud machine, from any device. See [cloud-terminal.md](cloud-terminal.md).
- **Bots signed in:** routines for bots whose threads run in sandboxes are scheduled by the cloud host. Routines for threads on a laptop are scheduled by the laptop that holds the lease, and are skipped (and shown as skipped) while it's offline.
- **Messages to laptop threads.** A message sent from the phone or web to a thread that runs on a laptop is queued in the account. The laptop picks it up when it's online. Until then, the thread shows "runs on <laptop>, offline".
- **Checked with `verify-loop`:** signed out, and signed in with both a sandbox thread and a thread on this computer.

### Stage 4: Sign-in uploads, sign-out copies down (about 4 days)

- Signing in uploads this computer's data into the account. Signing out copies the account onto this computer. Either way, the side being left is kept as it was.
- If both sides changed since the last switch (signing in again after working signed out), records merge by `rev` and `updatedAt`, and the newest wins. A thread with new turns on both sides becomes two threads, so no turn is lost.
- A second computer signing in to an account that already has data merges the same way, and its projects join the account's by git remote.
- Both use the same `copyStorage` and the same "Moving your data" screen as the first import. They're tested in both directions, including the merge.
- A sign-in or sign-out whose copy fails leaves the user where they were, with the message and Try again. It never lands them half in each.

### Stage 5: First cloud (GCP), broker and gateway (about 2 weeks, needs access)

- **5a. GCP** (about 1 week): Cloud Run, Cloud SQL, GCS, Cloud KMS, Cloud Scheduler and Secret Manager, in `europe-west1`, as Terraform in `infra/gcp`, plus the GCP adapters. The same container and the contract suite run against it unchanged. Set up a budget alert first.
- **5b. Broker and gateway** (about 1 week): host code never reads a raw key. It asks the broker for a model client, an MCP transport or a git credential, and model and remote MCP calls from laptop threads go through the cloud gateway. OAuth refresh happens only in the cloud host, one request at a time, so two refreshes can't sign the user out. MCP sign-in gets a hosted callback.

### Stage 6: Web, then phone

- **6a. The web build on the cloud** (about 1 week): the first client that isn't the desktop app. It proves the contract, sign-in and the change feed before any phone work.
- **6b. Phone** (several weeks, with its own plan). It needs an Apple Developer account (app id and push key), the Google Play Console, and a domain for the API.

## Cost

| stage | what                                              | time                | needs                               |
| ----- | ------------------------------------------------- | ------------------- | ----------------------------------- |
| 1     | make the local server safe, remove the files path | ~1.5 weeks          | nothing                             |
| 2     | async storage                                     | ~2.5–3 weeks        | nothing                             |
| 3     | signed in, on one machine                         | ~3 weeks            | Docker, a Daytona org on Tier 2     |
| 4     | sign-in upload, sign-out copy                     | ~4 days             | nothing                             |
| 5     | first cloud (GCP), broker, gateway                | ~2 weeks            | GCP project with billing            |
| later | another cloud (Azure, AWS)                        | ~1 week each        | an account there                    |
| 6     | web, then phone                                   | 1 week + phone plan | Apple and Google accounts, a domain |

Daytona's tier caps the total across running machines: Tier 1 is 10 vCPU and 10 GiB (two Medium machines), Tier 2 ($25 top-up) is 100 vCPU and 200 GiB (about 50 Medium machines running at once), so Tier 2 is needed for Stage 3 and Tier 3 or 4 before many users. That's about 9–10 weeks to a working cloud with web access, and phone work comes after that. Removing the files path goes first, since it leaves 2a fewer backends to make async; the rest of Stage 1 can run beside 2a. GCP access is needed by about week 7. The cloud-agnostic interfaces add about 3 days to Stage 3. Dropping the middle mode saves little time, since threads on this computer still need the change feed and leases, but it removes a mode to build, test and explain.

## Risks

- **Drifting into one cloud.** A convenient managed service (a queue, a cron, an identity product) quietly ties the host to GCP. The lint rule on cloud SDK imports and running the contract suite on the Docker setup in CI catch it.
- **One place holds every user's keys.** KMS encryption makes a database dump useless on its own. Only the host's service account can decrypt, and every decrypt is logged.
- **Keys copied to devices.** The broker and gateway keep keys in the cloud. A lost phone or a prompt-injected agent can use a key through the app but can't take it away.
- **Threads nobody is watching.** Threads started from the phone or by bot routines run with nobody at the laptop, so they get a conservative default approval policy.
- **Async refactor breaking things quietly.** About 250 call sites change. Each step lands on its own, with the contract suite and a `verify-loop` run on the dev build before the next one.
- **Sandbox cost.** Every signed-in thread uses a sandbox by default, so sandbox time per user is a real cost from the first day. Sandboxes stop when idle, unused ones are deleted after 5 days, Medium is the default size (about $0.17 an hour while running), and the budget alert comes before any user does.
- **Small disks.** Daytona's sizes have 3, 8 and 10 GiB of disk. A large repository with its installed dependencies and build output may not fit even on Large, and staying on Daytona's sizes means there's no bigger one. A full disk fails a thread's command with a clear "machine out of space" message pointing at the project's size setting.
- **Unpushed work.** A sandbox only sees what's pushed. Pushing for the user can't be silent: the app shows what it will push, to which branch, and never force-pushes.
- **Laptop latency when signed in.** If the change feed drops, the laptop checks the cloud on every request until it reconnects with its cursor: slower, but still correct.
- **The cloud being unreachable when signed in.** The laptop doesn't run on its local database instead. It shows that it's offline, keeps local turns that are running going as far as they can without saving, and retries. Whether turns may continue offline at all is open.
- **Subscription logins** through a vendor CLI may not be allowed to run from a shared server. They stay host data, for local threads only.
- **Version skew.** None locally, since app and server ship together. In the cloud, the handshake and add-first migrations let older apps keep working and let a bad deploy roll back.

## Open

- The App Store asks apps with Google sign-in to also offer a privacy-focused option such as Sign in with Apple, unless they're for one company's own staff. Add Apple sign-in on iPhone only, or ship the phone app only inside n8n at first?
- Who can sign up at first: anyone, an invite list, or n8n addresses only?

- Signing out while a sandbox thread is mid-turn: wait for it, or stop it?
- Which branch does the app push local changes to before a sandbox run: the current branch, or a branch of the thread's own?
- Who pays for sandbox time, and is there a free allowance? Does Large cost more, or need a plan?
- With two laptops, which one picks up a phone message for a laptop thread? The proposal is the one holding the lease, and otherwise the last one that ran it.
- Should bots send "thread finished" notifications again, and when signed in, on which devices?
- Do learned skills and memory follow the account across projects, or become per project once shared?
- Someone downgrades, works in the older version, then upgrades again. Today the newer files win and the database is set aside (`pg-set-aside`). Keep that, or does the database always win once it exists?
- Signed in with the cloud unreachable, may a local thread keep running and save when it's back, or does it stop?
