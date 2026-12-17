# Database Load-Testing Protocol: Thread & Message Scaling

## 1. Objective & Stop Criteria

Model the read latency of loading threads, messages, events, and thread lists in `n8n-io/loop`'s PostgreSQL storage layer (`PgThreadLog`, `PgRecords`, `SharedPgPool`) as total database volume scales from **1 thread / 1 message** upward until **either**:

1. **Latency ceiling:** Any primary thread-load operation reaches **≥ 5,000 ms (5s)** at `p95` (configurable via `--stop-metric`, defaulting to cold full-thread load on the largest thread bucket `readFull.max.p95Ms`, or median/p95 thread buckets), **or**
2. **Storage ceiling:** Total Postgres database size (`pg_database_size(current_database())`, including heap, TOAST, and all B-tree/GIN indexes) reaches **10 GiB (10,737,418,240 bytes)**.

Whichever limit is reached first terminates the run cleanly. If 10 GiB is reached before 5,000 ms (or a bounded test stops earlier), the harness fits linear and power-law regression models (`ms = a · N^b` and `ms = a · GB^b`) to project the 5s crossing point.

---

## 2. Calibrated Data Distribution Model

All synthetic datasets are scaled proportionally to a real slow cloud instance baseline (**1,116 threads**):

| Table                | Cloud Baseline (`N = 1,116`) | Scaling Ratio (per thread) | Notes                                                                    |
| -------------------- | ---------------------------: | -------------------------: | ------------------------------------------------------------------------ |
| `thread_logs`        |                        1,116 |                    `1.000` | 1 row per thread (`version`, `journal_version`, `size`)                  |
| `thread_messages`    |                      151,862 |                  `136.077` | `body` (`json`), `search_text`, generated `search_tsv` (GIN), `turn_num` |
| `thread_events`      |                      537,744 |                  `481.850` | `body` (`json`), `seq` (`~3.541` events per message)                     |
| `log_entries`        |                      330,965 |                  `296.564` | Append-only usage/telemetry streams (`usage/YYYY-MM.jsonl`)              |
| `records`            |                        1,211 |                    `1.085` | `1.000` `kind='threads'` + `0.085` `projects`/`bots`/`selection`         |
| `memories`           |                          413 |                    `0.370` | Active memories with `search_tsv` (GIN)                                  |
| `scratchpad_pads`    |                           10 |                    `0.009` | Min 1 pad once `N >= 10`                                                 |
| `scratchpad_entries` |                           69 |                    `0.062` | Distributed across existing pads (`~6.9` entries/pad)                    |
| `org_events`         |                          405 |                    `0.363` | Linear/Slack/GitHub L2 events with weighted `search_tsv` (GIN)           |

### Heavy-Tail Per-Thread Size Distribution

Real workspaces are not uniform — a handful of long-running agent threads dominate read latency and TOAST pressure while most threads are short.

- **Stage 0 (`N = 1`):** Exactly **1 thread with 1 message** and **2 events** (`turn.started`, `turn.finished`) — the absolute minimum baseline.
- **Stages `N ≥ 10`:** Each thread's message count is drawn deterministically from a 4-tier mixture whose expected mean matches **136.1 messages/thread** (and `~3.54` events per message):
  - **65% small threads:** `12–62` messages (mean ~37)
  - **25% medium threads:** `63–257` messages (mean ~160)
  - **8% large threads:** `258–742` messages (mean ~500)
  - **2% heavy ("whale") threads:** `743–2,457` messages (mean ~1,600; ~4–15 MB JSON each)
- **Payload realism & TOAST behavior:** Messages alternate between user turns (~250 B), assistant reasoning/markdown replies (~1.5–4 KB), and tool call/result payloads (~0.6–24 KB, heavy-tail). Text is assembled from varied technical vocabulary + unique identifiers per row so Postgres TOAST (`pglz`/`lz4`) and the `search_tsv` GIN index experience realistic compression ratios and posting-list growth rather than collapsing identical repeated strings.

---

## 3. Progression Ladder (Incremental Checkpoints)

Rather than rebuilding the database from scratch at every step, the harness grows the **same** database incrementally to each checkpoint, runs `ANALYZE`, and executes the full benchmark suite:

1. **Fixed early & calibrated checkpoints:**
   `1 → 10 → 50 → 100 → 250 → 500 → 1,116 (cloud baseline) → 2,000 → 3,500 → 5,000`
2. **Adaptive geometric continuation (until 5,000 ms or 10 GiB):**
   Above `5,000` threads, each next checkpoint multiplies thread count by `1.4×` (capped so the estimated incremental DB growth per step stays ≤ ~1 GiB, ensuring high resolution near the 5s knee and 10 GiB cap).

---

## 4. Operations Benchmarked at Each Checkpoint

Every benchmark call executes the **actual production code paths** in `packages/host/src/data/pg/` (`PgThreadLog`, `PgRecords`) against the full migrated schema (`migrations.ts`).

Target threads are re-selected at every checkpoint from the live `thread_logs` size distribution across four buckets:

- **`small`** (p25 thread by stored byte size)
- **`median`** (p50 thread by stored byte size)
- **`large`** (p95 thread by stored byte size)
- **`max`** (largest thread currently in the database)

| Operation            | Production Code Path                       | Cache State       | Buckets Measured                  | Why It Matters                                                     |
| -------------------- | ------------------------------------------ | ----------------- | --------------------------------- | ------------------------------------------------------------------ |
| `listThreads`        | `PgRecords.load('threads')`                | Cold SQL          | All threads                       | Sidebar / workspace boot (`ORDER BY pos, id`)                      |
| `manifestSummary`    | `PgThreadLog.manifestSummary()`            | Cold SQL          | All threads                       | Cloud sync manifest (`LATERAL` B-tree probes)                      |
| `readEventsWithMeta` | `PgThreadLog.readEventsWithMeta(id)`       | Cold (`forget()`) | `small`, `median`, `large`, `max` | **Primary UI thread-open path** (clicking a thread)                |
| `readHistory`        | `PgThreadLog.readHistory(id)`              | Cold (`forget()`) | `median`, `large`, `max`          | Model history load when starting a turn (`unpackHistory`)          |
| `readFull`           | `PgThreadLog.read(id)`                     | Cold (`forget()`) | `small`, `median`, `large`, `max` | Full thread load (messages + events in parallel)                   |
| `readFullWarm`       | `PgThreadLog.read(id)`                     | Warm LRU hit      | `max`                             | Isolates `JSON.parse` + `unpackHistory` CPU cost from Postgres I/O |
| `readTurnWindow`     | `PgThreadLog.readTurnWindow(id, midTurn)`  | Cold SQL          | `max`                             | Tests windowed turn lookup vs full history load                    |
| `listTurnSummaries`  | `PgThreadLog.listTurnSummaries(id, 0, 30)` | Cold SQL          | `max`                             | Tests paged turn listing on giant threads                          |
| `searchMessages`     | `PgThreadLog.search({query})`              | Cold SQL          | Account-wide                      | Tests GIN index (`thread_messages_search_tsv_idx`) scaling         |

Each operation runs `N` timed samples per checkpoint (default `5`, configurable via `--samples`) and records `min`, `p50`, `p95`, `max`, and `mean` in milliseconds.

---

## 5. Diagnostics & Environment Rules

### Cloud vs. Local Execution Modes

- **Cloud mode (`--mode cloud`, default):** Uses `SharedPgPool.forAccount(accountId)` with `sharedWriter: true`, wrapping every query in `BEGIN; SET LOCAL app.account_id = '...'; ... COMMIT` and exercising `readEventsWithMeta`'s single-transaction path and per-read metadata re-validation.
- **Local mode (`--mode local`):** Uses `sharedWriter: false` (desktop single-writer caches, `allMetas()` preloaded once).

### Avoiding Unrealistic Cache Artifacts

When running locally on a laptop with 32–64 GB RAM, the OS page cache will keep a 1–5 GB embedded Postgres cluster entirely in RAM, masking the disk I/O cliff that hits a `db-f1-micro` / small Cloud SQL instance (`shared_buffers = 128MB`, ~600 MB–4 GB RAM).

To reproduce cloud-like memory pressure locally, run Postgres in a memory-capped container and pass `--pg-url`:

```bash
# Example: Cloud SQL db-g1-small / db-f1-micro-like Postgres 17 container
docker run --rm -d --name loop-pg-bench \
  --memory=1g --memory-swap=1g \
  -e POSTGRES_PASSWORD=bench \
  -p 55432:5432 \
  postgres:17 \
  -c shared_buffers=128MB \
  -c effective_cache_size=384MB \
  -c work_mem=4MB \
  -c maintenance_work_mem=64MB \
  -c random_page_cost=1.1
```

### Telemetry Captured Per Checkpoint

- `pg_database_size(current_database())` (total DB bytes)
- Per-table heap (`pg_relation_size`), TOAST + indexes (`pg_total_relation_size`, `pg_indexes_size`), and exact row counts for all 9 data tables
- Buffer cache hit ratio from `pg_statio_user_tables`
- Node host memory (`rss`, `heapUsed`)
- `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` plans for `readEvents` (max), `readHistory` (max), `listThreads`, and `searchMessages` at key milestones (`1`, `1,116`, each ~1 GiB crossing, and the stop checkpoint)

---

## 6. Running the Protocol

All commands run from the `loop/` repository root:

```bash
# 1. Quick verification / smoke run (1 -> 100 threads, embedded Postgres)
pnpm --filter @n8n-loop/host bench:db-scale -- --max-threads 100 --samples 3

# 2. Cloud baseline calibration run (1 -> 1,116 threads, cloud shared-writer mode)
pnpm --filter @n8n-loop/host bench:db-scale -- --max-threads 1116 --mode cloud

# 3. Full scale protocol (1 thread -> 5,000 ms OR 10 GiB, whichever hits first)
pnpm --filter @n8n-loop/host bench:db-scale -- --mode cloud --stop-ms 5000 --max-gb 10

# 4. Against a dedicated memory-capped Docker Postgres or isolated benchmark database
#    (never point --pg-url at a shared/staging database that already has a memory_api schema;
#    the harness refuses to run if memory_api already exists)
pnpm --filter @n8n-loop/host bench:db-scale -- \
  --pg-url "postgres://postgres:bench@127.0.0.1:55432/postgres" \
  --mode cloud \
  --stop-ms 5000 \
  --max-gb 10 \
  --out /tmp/loop-db-scale-cloud
```

### Artifacts Produced

Written continuously to `--out` (default `<tmpdir>/loop-db-scale-<timestamp>/`):

- `checkpoints.jsonl` — Full structured telemetry per checkpoint (row counts, table/index sizes, all latency percentiles, cache hit ratio, `EXPLAIN` summaries)
- `checkpoints.csv` — Flat tabular dataset ready for spreadsheets / plotting
- `explains/` — Raw `EXPLAIN (ANALYZE, BUFFERS)` JSON plans at milestone checkpoints
- `report.md` — Summary report with progression table, storage breakdown, power-law/linear regression projections, and bottleneck diagnosis
