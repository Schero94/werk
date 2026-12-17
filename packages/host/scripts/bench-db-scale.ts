/**
 * Database Load-Testing Harness (`docs/database-load-testing-protocol.md`).
 *
 * Models thread/message loading latency from 1 thread / 1 message up to either:
 *   - 5,000 ms (5s) thread-load latency (`--stop-ms`, default 5000), OR
 *   - 10 GiB total Postgres database size (`--max-gb`, default 10)
 *
 * Scales all tables proportionally to a real slow cloud instance:
 *   thread_logs:        1,116  (1.000 / thread)
 *   thread_messages:  151,862  (136.077 / thread)
 *   thread_events:    537,744  (481.850 / thread)
 *   log_entries:      330,965  (296.564 / thread)
 *   records:            1,211  (1.085 / thread)
 *   memories:             413  (0.370 / thread)
 *   scratchpad_pads:       10  (0.009 / thread)
 *   scratchpad_entries:    69  (0.062 / thread)
 *   org_events:           405  (0.363 / thread)
 *
 * Usage:
 *   pnpm --filter @n8n-loop/host bench:db-scale -- [options]
 */
import {createHash} from 'node:crypto';
import {appendFileSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';

import {clearStalePid, startEmbeddedPostgres} from '../src/data/pg/local-pg';
import {migrate} from '../src/data/pg/migrations';
import {pgIntArray, pgTextArray} from '../src/data/pg/pg-helpers';
import {pgStorage, type PgStorage} from '../src/data/pg/pg-storage';
import {SharedPgPool} from '../src/data/pg/server-sql';
import type {Sql} from '../src/data/pg/sql';

// ---------------------------------------------------------------------------
// Cloud baseline ratios (calibrated to 1,116-thread cloud instance)
// ---------------------------------------------------------------------------
const CLOUD_BASELINE = {
  threads: 1_116,
  messagesPerThread: 151_862 / 1_116, // 136.077
  eventsPerMessage: 537_744 / 151_862, // 3.541
  logEntriesPerThread: 330_965 / 1_116, // 296.564
  extraRecordsPerThread: (1_211 - 1_116) / 1_116, // 0.0851 (projects, bots, etc.)
  memoriesPerThread: 413 / 1_116, // 0.3701
  scratchpadPadsPerThread: 10 / 1_116, // 0.00896
  scratchpadEntriesPerThread: 69 / 1_116, // 0.0618
  orgEventsPerThread: 405 / 1_116, // 0.3629
} as const;

const FIXED_CHECKPOINTS = [
  1, 10, 50, 100, 250, 500, 1_116, 2_000, 3_500, 5_000,
];

const INSERT_CHUNK = 500;
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

// ---------------------------------------------------------------------------
// CLI Arguments
// ---------------------------------------------------------------------------
const rawArgs = process.argv.slice(2);
const cliArgs = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

const {values} = parseArgs({
  args: cliArgs,
  allowPositionals: true,
  options: {
    'pg-url': {type: 'string'},
    schema: {type: 'string'},
    mode: {type: 'string', default: 'cloud'}, // 'cloud' | 'local'
    'stop-ms': {type: 'string', default: '5000'},
    'max-gb': {type: 'string', default: '10'},
    'max-threads': {type: 'string'},
    samples: {type: 'string', default: '5'},
    seed: {type: 'string', default: '42'},
    out: {type: 'string'},
    'keep-db': {type: 'boolean', default: false},
    'stop-metric': {type: 'string', default: 'readFull.max.p95Ms'},
  },
});

const mode = values.mode === 'local' ? 'local' : 'cloud';
const stopMs = Number(values['stop-ms']);
const maxGb = Number(values['max-gb']);
const maxDbBytes = maxGb * GIB;
const maxThreads = values['max-threads'] ? Number(values['max-threads']) : null;
const samples = Math.max(1, Number(values.samples));
const seed = Number(values.seed);
const stopMetricPath = values['stop-metric']!;
const outDir = resolve(
  values.out ?? join(tmpdir(), `loop-db-scale-${Date.now()}`),
);

mkdirSync(join(outDir, 'explains'), {recursive: true});

// ---------------------------------------------------------------------------
// Deterministic PRNG & realistic content synthesis
// ---------------------------------------------------------------------------
class Prng {
  private state: number;

  constructor(s: number) {
    this.state = s >>> 0 || 1;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)]!;
  }
}

const VOCAB = [
  'postgres',
  'query',
  'index',
  'vacuum',
  'transaction',
  'thread',
  'message',
  'event',
  'compaction',
  'checkpoint',
  'pipeline',
  'latency',
  'throughput',
  'memory',
  'worker',
  'sandbox',
  'worktree',
  'branch',
  'migration',
  'schema',
  'tenant',
  'isolation',
  'policy',
  'buffer',
  'cache',
  'eviction',
  'renderer',
  'transcript',
  'streaming',
  'journal',
  'recovery',
  'snapshot',
  'storage',
  'remote',
  'sync',
  'tombstone',
  'lease',
  'scheduler',
  'routine',
  'trigger',
  'webhook',
  'oauth',
  'session',
  'token',
  'context',
  'budget',
  'embedding',
  'retrieval',
  'planner',
  'executor',
  'dispatch',
  'handler',
  'channel',
  'socket',
  'payload',
  'artifact',
  'preview',
  'canvas',
  'terminal',
  'command',
  'exitcode',
  'stdout',
  'stderr',
  'ripgrep',
  'typescript',
  'electron',
  'vitest',
  'turborepo',
  'monorepo',
  'workspace',
  'project',
  'repository',
  'commit',
  'diff',
  'patch',
  'merge',
  'rebase',
  'conflict',
  'review',
  'approval',
  'deployment',
  'container',
  'cloudrun',
  'cloudsql',
  'metrics',
  'telemetry',
  'histogram',
  'percentile',
  'saturation',
  'backpressure',
  'deadlock',
  'timeout',
  'retry',
  'backoff',
  'circuit',
  'breaker',
] as const;

const SEARCH_QUERIES = [
  'postgres vacuum',
  'thread compaction',
  'cloudsql latency',
  'worktree rebase',
  'journal recovery',
  'tenant isolation',
  'renderer transcript',
  'ripgrep typescript',
] as const;

const TOOLS = [
  'run_command',
  'read_file',
  'multi_edit',
  'edit_file',
  'search',
  'write_file',
  'call_tool',
] as const;

/** Produces varied, low-compressibility prose so Postgres TOAST and GIN indexes behave realistically. */
function synthText(rng: Prng, targetBytes: number, tag: string): string {
  const parts: string[] = [tag];
  let len = tag.length;

  while (len < targetBytes) {
    const w1 = rng.pick(VOCAB);
    const w2 = rng.pick(VOCAB);
    const w3 = rng.pick(VOCAB);
    const w4 = rng.pick(VOCAB);
    const num = rng.int(100, 99_999);
    const chunk = ` ${w1}_${num} ${w2} ${w3}.${w4}(${rng.int(1, 999)})`;
    parts.push(chunk);
    len += chunk.length;
  }

  return parts.join('').slice(0, targetBytes);
}

/**
 * Draws a thread's message count from a 4-tier heavy-tail mixture calibrated to
 * mean = 136.08 messages/thread (matching 151,862 messages across 1,116 threads).
 */
function sampleMessageCount(rng: Prng, isStageZeroSingle: boolean): number {
  if (isStageZeroSingle) return 1;
  const u = rng.next();
  if (u < 0.65) return rng.int(12, 62); // small: mean 37 -> 24.05
  if (u < 0.9) return rng.int(63, 257); // medium: mean 160 -> 40.00
  if (u < 0.98) return rng.int(258, 742); // large: mean 500 -> 40.00

  return rng.int(743, 2_457); // whale: mean 1600 -> 32.00 (total E[X] ≈ 136.05)
}

/** Heavy-tail tool output byte size (median ~700 B, p95 ~8 KB, p99 ~22 KB). */
function sampleToolOutputBytes(rng: Prng): number {
  const u = rng.next();
  if (u < 0.5) return rng.int(200, 900);
  if (u < 0.85) return rng.int(900, 3_500);
  if (u < 0.96) return rng.int(3_500, 10_000);

  return rng.int(10_000, 24_000);
}

function sha1Base64(text: string): string {
  return createHash('sha1').update(text).digest('base64');
}

// ---------------------------------------------------------------------------
// Stats helpers
// ---------------------------------------------------------------------------
interface LatencyStats {
  samples: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  meanMs: number;
}

function summarizeLatencies(raw: readonly number[]): LatencyStats {
  const sorted = [...raw].sort((a, b) => a - b);
  const n = sorted.length;
  const pct = (p: number) =>
    sorted[Math.max(0, Math.min(n - 1, Math.ceil(p * n) - 1))]!;

  const sum = sorted.reduce((a, b) => a + b, 0);
  const r2 = (v: number) => Math.round(v * 100) / 100;

  return {
    samples: n,
    minMs: r2(sorted[0]!),
    p50Ms: r2(pct(0.5)),
    p95Ms: r2(pct(0.95)),
    maxMs: r2(sorted[n - 1]!),
    meanMs: r2(sum / n),
  };
}

async function timeSamples(
  count: number,
  fn: (i: number) => Promise<void>,
): Promise<LatencyStats> {
  const times: number[] = [];

  for (let i = 0; i < count; i++) {
    const t0 = performance.now();
    await fn(i);
    times.push(performance.now() - t0);
  }

  return summarizeLatencies(times);
}

// ---------------------------------------------------------------------------
// Incremental Seeder
// ---------------------------------------------------------------------------
interface SeedCounters {
  threads: number;
  messages: number;
  events: number;
  logEntries: number;
  extraRecords: number;
  memories: number;
  scratchpadPads: number;
  scratchpadEntries: number;
  orgEvents: number;
}

class IncrementalSeeder {
  readonly counters: SeedCounters = {
    threads: 0,
    messages: 0,
    events: 0,
    logEntries: 0,
    extraRecords: 0,
    memories: 0,
    scratchpadPads: 0,
    scratchpadEntries: 0,
    orgEvents: 0,
  };

  private readonly rng: Prng;
  private readonly projectIds: string[] = [];
  private readonly padIds: string[] = [];
  private versionSeq = 1;
  private readonly baseTs = Date.now() - 90 * 86_400_000;

  constructor(
    private readonly sql: Sql,
    private readonly accountId: string,
    seedVal: number,
  ) {
    this.rng = new Prng(seedVal);
  }

  async growTo(targetThreads: number): Promise<void> {
    const deltaThreads = targetThreads - this.counters.threads;
    if (deltaThreads <= 0) return;

    // Ensure at least 1 project exists.
    if (this.projectIds.length === 0) {
      await this.seedExtraRecords(
        Math.max(
          1,
          Math.round(targetThreads * CLOUD_BASELINE.extraRecordsPerThread),
        ),
      );
    } else {
      const wantExtra = Math.round(
        targetThreads * CLOUD_BASELINE.extraRecordsPerThread,
      );

      if (wantExtra > this.counters.extraRecords) {
        await this.seedExtraRecords(wantExtra - this.counters.extraRecords);
      }
    }

    // Seed threads in batches of up to 25 threads per transaction to keep WAL/memory bounded.
    const BATCH_THREADS = 25;
    let remaining = deltaThreads;

    while (remaining > 0) {
      const take = Math.min(BATCH_THREADS, remaining);
      await this.seedThreadBatch(take, targetThreads === 1);
      remaining -= take;
    }

    // Scale companion tables to match cloud ratios.
    const wantLogs =
      targetThreads === 1
        ? 1
        : Math.round(targetThreads * CLOUD_BASELINE.logEntriesPerThread);

    if (wantLogs > this.counters.logEntries) {
      await this.seedLogEntries(wantLogs - this.counters.logEntries);
    }

    const wantMemories =
      targetThreads === 1
        ? 0
        : Math.round(targetThreads * CLOUD_BASELINE.memoriesPerThread);

    if (wantMemories > this.counters.memories) {
      await this.seedMemories(wantMemories - this.counters.memories);
    }

    const wantPads =
      targetThreads < 10
        ? 0
        : Math.max(
            1,
            Math.round(targetThreads * CLOUD_BASELINE.scratchpadPadsPerThread),
          );

    if (wantPads > this.counters.scratchpadPads) {
      await this.seedScratchpadPads(wantPads - this.counters.scratchpadPads);
    }

    const wantPadEntries =
      targetThreads < 10
        ? 0
        : Math.round(targetThreads * CLOUD_BASELINE.scratchpadEntriesPerThread);

    if (wantPadEntries > this.counters.scratchpadEntries) {
      await this.seedScratchpadEntries(
        wantPadEntries - this.counters.scratchpadEntries,
      );
    }

    const wantOrgEvents =
      targetThreads === 1
        ? 0
        : Math.round(targetThreads * CLOUD_BASELINE.orgEventsPerThread);

    if (wantOrgEvents > this.counters.orgEvents) {
      await this.seedOrgEvents(wantOrgEvents - this.counters.orgEvents);
    }
  }

  private async seedThreadBatch(
    count: number,
    isStageZeroSingle: boolean,
  ): Promise<void> {
    const recIds: string[] = [];
    const recPos: number[] = [];
    const recData: string[] = [];

    const logTids: string[] = [];
    const logVers: number[] = [];
    const logSizes: number[] = [];
    const logEventCounts: number[] = [];

    const msgTids: string[] = [];
    const msgIdxs: number[] = [];
    const msgHashes: string[] = [];
    const msgBodies: string[] = [];
    const msgSearch: string[] = [];
    const msgTurns: number[] = [];

    const evtTids: string[] = [];
    const evtIdxs: number[] = [];
    const evtSeqs: number[] = [];
    const evtHashes: string[] = [];
    const evtBodies: string[] = [];

    for (let t = 0; t < count; t++) {
      const threadNum = this.counters.threads + 1;
      const tid = `thr_${String(threadNum).padStart(7, '0')}`;
      const projectId = this.rng.pick(this.projectIds);
      const createdAt = this.baseTs + threadNum * 60_000;
      const msgCount = sampleMessageCount(this.rng, isStageZeroSingle);
      const evtCount = isStageZeroSingle
        ? 2
        : Math.max(
            2,
            Math.round(
              msgCount *
                CLOUD_BASELINE.eventsPerMessage *
                (0.85 + this.rng.next() * 0.3),
            ),
          );

      let threadBytes = 0;
      let turnNum = 0;

      for (let m = 0; m < msgCount; m++) {
        // Realistic conversation structure: 1 user message every ~6-10 messages, rest assistant + tool results.
        const isUser = m === 0 || m % this.rng.int(6, 10) === 0;
        const isTool = !isUser && m % 2 === 0;
        if (isUser) turnNum++;

        let bodyObj: Record<string, unknown>;
        let searchText: string;

        if (isUser) {
          const text = synthText(
            this.rng,
            this.rng.int(120, 420),
            `User turn ${turnNum} in ${tid}:`,
          );

          searchText = text;
          bodyObj = {role: 'user', content: [{type: 'text', text}]};
        } else if (isTool) {
          const toolName = this.rng.pick(TOOLS);
          const outBytes = sampleToolOutputBytes(this.rng);
          const output = synthText(
            this.rng,
            outBytes,
            `[${toolName}] output for ${tid}#${m}:`,
          );

          searchText = output.slice(0, 1_500);
          bodyObj = {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: `call_${threadNum}_${m}`,
                toolName,
                output: {type: 'text', value: output},
              },
            ],
          };
        } else {
          const text = synthText(
            this.rng,
            this.rng.int(600, 2_800),
            `Assistant step ${m} (turn ${turnNum}):`,
          );

          searchText = text;
          bodyObj = {
            role: 'assistant',
            content: [
              {type: 'text', text},
              {
                type: 'tool-call',
                toolCallId: `call_${threadNum}_${m + 1}`,
                toolName: this.rng.pick(TOOLS),
                input: {path: `packages/host/src/module_${m % 40}.ts`},
              },
            ],
          };
        }

        const bodyJson = JSON.stringify(bodyObj);
        threadBytes += bodyJson.length;
        msgTids.push(tid);
        msgIdxs.push(m);
        msgHashes.push(sha1Base64(bodyJson));
        msgBodies.push(bodyJson);
        msgSearch.push(searchText);
        msgTurns.push(Math.max(1, turnNum));
      }

      for (let e = 0; e < evtCount; e++) {
        const ts = createdAt + e * 1_500;
        let evtObj: Record<string, unknown>;

        if (e === 0) {
          evtObj = {type: 'turn.started', sessionId: tid, seq: e, at: ts};
        } else if (e === evtCount - 1) {
          evtObj = {
            type: 'turn.finished',
            sessionId: tid,
            seq: e,
            at: ts,
            status: 'done',
          };
        } else if (e % 4 === 1) {
          evtObj = {
            type: 'assistant.delta',
            sessionId: tid,
            seq: e,
            text: synthText(this.rng, this.rng.int(220, 950), `delta_${e}`),
          };
        } else if (e % 4 === 2) {
          evtObj = {
            type: 'tool.started',
            sessionId: tid,
            seq: e,
            callId: `call_${threadNum}_${e}`,
            name: this.rng.pick(TOOLS),
            input: {command: `pnpm test --filter module_${e % 50}`},
          };
        } else {
          evtObj = {
            type: 'tool.finished',
            sessionId: tid,
            seq: e,
            callId: `call_${threadNum}_${e - 1}`,
            name: this.rng.pick(TOOLS),
            ok: true,
            output: synthText(this.rng, this.rng.int(180, 1_100), `res_${e}`),
          };
        }

        const bodyJson = JSON.stringify(evtObj);
        threadBytes += bodyJson.length;
        evtTids.push(tid);
        evtIdxs.push(e);
        evtSeqs.push(e);
        evtHashes.push(sha1Base64(bodyJson));
        evtBodies.push(bodyJson);
      }

      const updatedAt = createdAt + evtCount * 1_500;
      const metaObj = {
        id: tid,
        projectId,
        worktreeId: null,
        placement: 'cloud',
        title: `Thread ${threadNum}: ${this.rng.pick(VOCAB)} ${this.rng.pick(VOCAB)}`,
        createdAt,
        updatedAt,
        contextLimit: 200_000,
      };

      recIds.push(tid);
      recPos.push(threadNum);
      recData.push(JSON.stringify(metaObj));

      logTids.push(tid);
      logVers.push(this.versionSeq++);
      logSizes.push(threadBytes);
      logEventCounts.push(evtCount);

      this.counters.threads++;
      this.counters.messages += msgCount;
      this.counters.events += evtCount;
    }

    await this.sql.transaction(async tx => {
      await tx.query(
        `insert into records (account_id, kind, id, rev, pos, data)
         select $1, 'threads', u.id, 1, u.pos, u.data::json
         from unnest($2::text[], $3::bigint[], $4::text[]) as u(id, pos, data)`,
        [
          this.accountId,
          pgTextArray(recIds),
          pgIntArray(recPos),
          pgTextArray(recData),
        ],
      );

      const hasEventCount =
        (
          await tx.query<{ok: number}>(
            `select 1 as ok from information_schema.columns
             where table_schema = current_schema() and table_name = 'thread_logs' and column_name = 'event_count'`,
          )
        ).length > 0;

      if (hasEventCount) {
        await tx.query(
          `insert into thread_logs (account_id, thread_id, version, journal_version, size, event_count)
           select $1, u.tid, u.ver, 0, u.sz, u.ev_cnt
           from unnest($2::text[], $3::bigint[], $4::bigint[], $5::int[]) as u(tid, ver, sz, ev_cnt)`,
          [
            this.accountId,
            pgTextArray(logTids),
            pgIntArray(logVers),
            pgIntArray(logSizes),
            pgIntArray(logEventCounts),
          ],
        );
      } else {
        await tx.query(
          `insert into thread_logs (account_id, thread_id, version, journal_version, size)
           select $1, u.tid, u.ver, 0, u.sz
           from unnest($2::text[], $3::bigint[], $4::bigint[]) as u(tid, ver, sz)`,
          [
            this.accountId,
            pgTextArray(logTids),
            pgIntArray(logVers),
            pgIntArray(logSizes),
          ],
        );
      }

      for (let i = 0; i < msgTids.length; i += INSERT_CHUNK) {
        const end = i + INSERT_CHUNK;
        await tx.query(
          `insert into thread_messages (account_id, thread_id, idx, hash, body, search_text, turn_num)
           select $1, u.tid, u.idx, u.hash, u.body::json, u.search_text, u.turn_num
           from unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::text[], $7::int[])
             as u(tid, idx, hash, body, search_text, turn_num)`,
          [
            this.accountId,
            pgTextArray(msgTids.slice(i, end)),
            pgIntArray(msgIdxs.slice(i, end)),
            pgTextArray(msgHashes.slice(i, end)),
            pgTextArray(msgBodies.slice(i, end)),
            pgTextArray(msgSearch.slice(i, end)),
            pgIntArray(msgTurns.slice(i, end)),
          ],
        );
      }

      for (let i = 0; i < evtTids.length; i += INSERT_CHUNK) {
        const end = i + INSERT_CHUNK;
        await tx.query(
          `insert into thread_events (account_id, thread_id, idx, seq, hash, body)
           select $1, u.tid, u.idx, u.seq, u.hash, u.body::json
           from unnest($2::text[], $3::int[], $4::bigint[], $5::text[], $6::text[])
             as u(tid, idx, seq, hash, body)`,
          [
            this.accountId,
            pgTextArray(evtTids.slice(i, end)),
            pgIntArray(evtIdxs.slice(i, end)),
            pgIntArray(evtSeqs.slice(i, end)),
            pgTextArray(evtHashes.slice(i, end)),
            pgTextArray(evtBodies.slice(i, end)),
          ],
        );
      }
    });
  }

  private async seedExtraRecords(count: number): Promise<void> {
    const kinds: string[] = [];
    const ids: string[] = [];
    const pos: number[] = [];
    const data: string[] = [];

    for (let i = 0; i < count; i++) {
      const n = ++this.counters.extraRecords;
      const isProject = this.projectIds.length < 8 || n % 4 === 1;
      const kind = isProject ? 'projects' : 'bots';
      const id = `${kind}_${n}`;
      if (isProject) this.projectIds.push(id);
      kinds.push(kind);
      ids.push(id);
      pos.push(n);
      data.push(
        JSON.stringify({
          id,
          name: `${kind}-${n}`,
          createdAt: this.baseTs + n * 1000,
        }),
      );
    }

    await this.sql.query(
      `insert into records (account_id, kind, id, rev, pos, data)
       select $1, u.kind, u.id, 1, u.pos, u.data::json
       from unnest($2::text[], $3::text[], $4::bigint[], $5::text[]) as u(kind, id, pos, data)`,
      [
        this.accountId,
        pgTextArray(kinds),
        pgTextArray(ids),
        pgIntArray(pos),
        pgTextArray(data),
      ],
    );
  }

  private async seedLogEntries(count: number): Promise<void> {
    const streams = [
      'usage/2026-10.jsonl',
      'usage/2026-11.jsonl',
      'usage/2026-12.jsonl',
    ];

    let left = count;

    while (left > 0) {
      const take = Math.min(INSERT_CHUNK * 4, left);
      const st: string[] = [];
      const entries: string[] = [];

      for (let i = 0; i < take; i++) {
        const n = ++this.counters.logEntries;
        st.push(streams[n % streams.length]!);
        entries.push(
          JSON.stringify({
            ts: this.baseTs + n * 500,
            threadId: `thr_${String(this.rng.int(1, Math.max(1, this.counters.threads))).padStart(7, '0')}`,
            model: 'claude-sonnet-4-5',
            inputTokens: this.rng.int(1_000, 40_000),
            outputTokens: this.rng.int(100, 4_000),
            cacheReadTokens: this.rng.int(500, 35_000),
            costUsd: +(this.rng.next() * 0.08).toFixed(5),
          }),
        );
      }

      await this.sql.query(
        `insert into log_entries (account_id, stream, entry)
         select $1, u.stream, u.entry::json
         from unnest($2::text[], $3::text[]) as u(stream, entry)`,
        [this.accountId, pgTextArray(st), pgTextArray(entries)],
      );

      left -= take;
    }
  }

  private async seedMemories(count: number): Promise<void> {
    const ids: string[] = [];
    const scopes: string[] = [];
    const topics: string[] = [];
    const updated: number[] = [];
    const data: string[] = [];
    const search: string[] = [];

    for (let i = 0; i < count; i++) {
      const n = ++this.counters.memories;
      const text = synthText(this.rng, this.rng.int(120, 360), `Memory ${n}:`);
      ids.push(`mem_${n}`);
      scopes.push(
        n % 3 === 0 ? 'user' : `project:${this.rng.pick(this.projectIds)}`,
      );

      topics.push(this.rng.pick(VOCAB));
      updated.push(this.baseTs + n * 10_000);
      data.push(JSON.stringify({id: `mem_${n}`, text}));
      search.push(text);
    }

    for (let i = 0; i < ids.length; i += INSERT_CHUNK) {
      const end = i + INSERT_CHUNK;
      await this.sql.query(
        `insert into memories (account_id, id, scope_key, topic, status, pinned, updated_at, data, search_text)
         select $1, u.id, u.scope, u.topic, 'active', false, u.upd, u.data::json, u.search
         from unnest($2::text[], $3::text[], $4::text[], $5::bigint[], $6::text[], $7::text[])
           as u(id, scope, topic, upd, data, search)`,
        [
          this.accountId,
          pgTextArray(ids.slice(i, end)),
          pgTextArray(scopes.slice(i, end)),
          pgTextArray(topics.slice(i, end)),
          pgIntArray(updated.slice(i, end)),
          pgTextArray(data.slice(i, end)),
          pgTextArray(search.slice(i, end)),
        ],
      );
    }
  }

  private async seedScratchpadPads(count: number): Promise<void> {
    const ids: string[] = [];
    const titles: string[] = [];
    const ts: number[] = [];

    for (let i = 0; i < count; i++) {
      const n = ++this.counters.scratchpadPads;
      const id = `pad_${n}`;
      this.padIds.push(id);
      ids.push(id);
      titles.push(`Pad ${n}`);
      ts.push(this.baseTs + n * 10_000);
    }

    await this.sql.query(
      `insert into scratchpad_pads (account_id, id, title, description, kind, ttl_ms, created_at, updated_at)
       select $1, u.id, u.title, '', 'general', 604800000, u.ts, u.ts
       from unnest($2::text[], $3::text[], $4::bigint[]) as u(id, title, ts)`,
      [this.accountId, pgTextArray(ids), pgTextArray(titles), pgIntArray(ts)],
    );
  }

  private async seedScratchpadEntries(count: number): Promise<void> {
    if (this.padIds.length === 0) return;
    const ids: string[] = [];
    const pads: string[] = [];
    const keys: string[] = [];
    const contents: string[] = [];
    const ts: number[] = [];
    const exp: number[] = [];

    for (let i = 0; i < count; i++) {
      const n = ++this.counters.scratchpadEntries;
      const now = this.baseTs + n * 5_000;
      ids.push(`spe_${n}`);
      pads.push(this.padIds[n % this.padIds.length]!);
      keys.push(`key_${n}`);
      contents.push(synthText(this.rng, 300, `Scratchpad entry ${n}:`));
      ts.push(now);
      exp.push(now + 604_800_000);
    }

    await this.sql.query(
      `insert into scratchpad_entries
         (account_id, id, pad_id, entry_key, content, data, version, created_by, updated_by, created_at, updated_at, expires_at)
       select $1, u.id, u.pad, u.key, u.content, '{}'::json, 1, 'bench', 'bench', u.ts, u.ts, u.exp
       from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::bigint[], $7::bigint[])
         as u(id, pad, key, content, ts, exp)`,
      [
        this.accountId,
        pgTextArray(ids),
        pgTextArray(pads),
        pgTextArray(keys),
        pgTextArray(contents),
        pgIntArray(ts),
        pgIntArray(exp),
      ],
    );
  }

  private async seedOrgEvents(count: number): Promise<void> {
    const ids: string[] = [];
    const sources: string[] = [];
    const exts: string[] = [];
    const titles: string[] = [];
    const bodies: string[] = [];
    const ts: number[] = [];

    for (let i = 0; i < count; i++) {
      const n = ++this.counters.orgEvents;
      ids.push(`oe_${n}`);
      sources.push(n % 3 === 0 ? 'linear' : n % 3 === 1 ? 'slack' : 'github');
      exts.push(`ext_${n}`);
      titles.push(
        `Event ${n}: ${this.rng.pick(VOCAB)} ${this.rng.pick(VOCAB)}`,
      );

      bodies.push(
        synthText(this.rng, this.rng.int(250, 1_200), `OrgEvent ${n}:`),
      );

      ts.push(this.baseTs + n * 15_000);
    }

    for (let i = 0; i < ids.length; i += INSERT_CHUNK) {
      const end = i + INSERT_CHUNK;
      await this.sql.query(
        `insert into org_events
           (account_id, id, source_type, external_id, visibility, title, body, occurred_at, ingested_at, metadata)
         select $1, u.id, u.src, u.ext, 'org', u.title, u.body, u.ts, u.ts, '{}'::json
         from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::bigint[])
           as u(id, src, ext, title, body, ts)`,
        [
          this.accountId,
          pgTextArray(ids.slice(i, end)),
          pgTextArray(sources.slice(i, end)),
          pgTextArray(exts.slice(i, end)),
          pgTextArray(titles.slice(i, end)),
          pgTextArray(bodies.slice(i, end)),
          pgIntArray(ts.slice(i, end)),
        ],
      );
    }
  }
}

// ---------------------------------------------------------------------------
// DB telemetry & EXPLAIN capture
// ---------------------------------------------------------------------------
interface TableSizeRow {
  table: string;
  totalBytes: number;
  heapBytes: number;
  indexBytes: number;
}

interface DbStats {
  dbSizeBytes: number;
  cacheHitRatio: number;
  tables: TableSizeRow[];
}

async function collectDbStats(adminSql: Sql): Promise<DbStats> {
  const dbRows = await adminSql.query<{sz: string}>(
    'select pg_database_size(current_database())::text as sz',
  );

  const dbSizeBytes = Number(dbRows[0]?.sz ?? 0);

  const tblRows = await adminSql.query<{
    relname: string;
    total_bytes: string;
    heap_bytes: string;
    index_bytes: string;
  }>(
    `select
       c.relname,
       pg_total_relation_size(c.oid)::text as total_bytes,
       pg_relation_size(c.oid)::text as heap_bytes,
       pg_indexes_size(c.oid)::text as index_bytes
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where c.relkind = 'r'
       and n.nspname = current_schema()
       and c.relname in (
         'thread_logs', 'thread_messages', 'thread_events',
         'log_entries', 'records', 'memories',
         'scratchpad_pads', 'scratchpad_entries', 'org_events'
       )
     order by pg_total_relation_size(c.oid) desc`,
  );

  const ioRows = await adminSql.query<{hit_ratio: string | null}>(
    `select
       case
         when coalesce(sum(heap_blks_hit + heap_blks_read), 0) = 0 then 1.0
         else sum(heap_blks_hit)::numeric / nullif(sum(heap_blks_hit + heap_blks_read), 0)
       end::text as hit_ratio
     from pg_statio_user_tables`,
  );

  return {
    dbSizeBytes,
    cacheHitRatio: Number(Number(ioRows[0]?.hit_ratio ?? 1).toFixed(4)),
    tables: tblRows.map(r => ({
      table: r.relname,
      totalBytes: Number(r.total_bytes),
      heapBytes: Number(r.heap_bytes),
      indexBytes: Number(r.index_bytes),
    })),
  };
}

interface BucketTargets {
  small: {id: string; size: number};
  median: {id: string; size: number};
  large: {id: string; size: number};
  max: {id: string; size: number};
}

async function selectBucketTargets(
  sql: Sql,
  accountId: string,
): Promise<BucketTargets> {
  const rows = await sql.query<{thread_id: string; size_text: string}>(
    `select thread_id, size::text as size_text
     from thread_logs
     where account_id = $1
     order by thread_logs.size asc, thread_id asc`,
    [accountId],
  );

  const n = rows.length;

  const pick = (p: number) => {
    const r = rows[Math.min(n - 1, Math.floor(p * (n - 1)))]!;

    return {id: r.thread_id, size: Number(r.size_text)};
  };

  return {
    small: pick(0.25),
    median: pick(0.5),
    large: pick(0.95),
    max: pick(1.0),
  };
}

async function captureExplains(
  sql: Sql,
  accountId: string,
  checkpointThreads: number,
  maxThreadId: string,
): Promise<
  Record<string, {execMs: number; sharedHit: number; sharedRead: number}>
> {
  const queries: Record<string, {text: string; params: (string | number)[]}> = {
    readEvents_max: {
      text: `explain (analyze, buffers, format json)
             select '[' || coalesce(string_agg(body::text, ',' order by idx), '') || ']' as body
             from thread_events where account_id = $1 and thread_id = $2`,
      params: [accountId, maxThreadId],
    },
    readHistory_max: {
      text: `explain (analyze, buffers, format json)
             select '[' || coalesce(string_agg(body::text, ',' order by idx), '') || ']' as body
             from thread_messages where account_id = $1 and thread_id = $2`,
      params: [accountId, maxThreadId],
    },
    listThreads: {
      text: `explain (analyze, buffers, format json)
             select data from records where account_id = $1 and kind = 'threads' order by pos, id`,
      params: [accountId],
    },
    searchMessages: {
      text: `explain (analyze, buffers, format json)
             with candidates as materialized (
               select m.thread_id, m.idx, m.turn_num,
                      ts_rank_cd(m.search_tsv, websearch_to_tsquery('english', $2), 32) as rank
               from thread_messages m
               where m.account_id = $1 and m.search_tsv @@ websearch_to_tsquery('english', $2)
               limit 2000
             ),
             dedup as (
               select distinct on (c.thread_id) c.thread_id, c.idx, c.turn_num, c.rank
               from candidates c
               order by c.thread_id, c.rank desc, c.idx desc
             ),
             top_hits as (
               select thread_id, idx, turn_num, rank
               from dedup
               order by rank desc, idx desc
               limit 20
             )
             select t.thread_id, t.idx, t.turn_num,
                    ts_headline('english', coalesce(m.search_text, ''), websearch_to_tsquery('english', $2),
                      'MaxFragments=2, MaxWords=30, MinWords=10, StartSel=<<, StopSel=>>') as snippet,
                    t.rank
             from top_hits t
             join thread_messages m
               on m.account_id = $1 and m.thread_id = t.thread_id and m.idx = t.idx
             order by t.rank desc, t.idx desc`,
      params: [accountId, SEARCH_QUERIES[0]],
    },
  };

  const summary: Record<
    string,
    {execMs: number; sharedHit: number; sharedRead: number}
  > = {};

  for (const [name, q] of Object.entries(queries)) {
    const res = await sql.query<{'QUERY PLAN': unknown[]}>(q.text, q.params);
    const plan = res[0]?.['QUERY PLAN']?.[0] as
      | {
          'Execution Time'?: number;
          Plan?: {
            'Shared Hit Blocks'?: number;
            'Shared Read Blocks'?: number;
          };
        }
      | undefined;

    writeFileSync(
      join(outDir, 'explains', `threads-${checkpointThreads}-${name}.json`),
      JSON.stringify(res[0]?.['QUERY PLAN'] ?? [], null, 2),
    );

    summary[name] = {
      execMs: Math.round((plan?.['Execution Time'] ?? 0) * 100) / 100,
      sharedHit: plan?.Plan?.['Shared Hit Blocks'] ?? 0,
      sharedRead: plan?.Plan?.['Shared Read Blocks'] ?? 0,
    };
  }

  return summary;
}

// ---------------------------------------------------------------------------
// Checkpoint measurement
// ---------------------------------------------------------------------------
interface CheckpointRecord {
  checkpoint: number;
  targetThreads: number;
  counters: SeedCounters;
  dbSizeBytes: number;
  dbSizeMB: number;
  cacheHitRatio: number;
  tableSizesMB: Record<string, number>;
  targets: BucketTargets;
  seedElapsedSec: number;
  hostRssMB: number;
  hostHeapMB: number;
  ops: {
    listThreads: LatencyStats;
    manifestSummary: LatencyStats;
    readEventsWithMeta: Record<keyof BucketTargets, LatencyStats>;
    readHistory: Record<'median' | 'large' | 'max', LatencyStats>;
    readFull: Record<keyof BucketTargets, LatencyStats>;
    readFullWarmMax: LatencyStats;
    readTurnWindowMax: LatencyStats;
    listTurnSummariesMax: LatencyStats;
    searchMessages: LatencyStats;
  };
  explains?: Record<
    string,
    {execMs: number; sharedHit: number; sharedRead: number}
  >;
}

function getMetricByPath(record: CheckpointRecord, pathStr: string): number {
  const parts = pathStr.split('.');
  let cur: unknown = record.ops;

  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in cur) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      throw new Error(
        `Invalid --stop-metric path "${pathStr}": missing segment "${p}"`,
      );
    }
  }

  if (typeof cur !== 'number' || !Number.isFinite(cur)) {
    throw new Error(
      `Invalid --stop-metric path "${pathStr}": resolved to non-numeric value`,
    );
  }

  return cur;
}

async function runCheckpointBench(
  storage: PgStorage,
  sql: Sql,
  accountId: string,
  targets: BucketTargets,
  sampleCount: number,
): Promise<CheckpointRecord['ops']> {
  const listThreads = await timeSamples(sampleCount, async () => {
    await storage.records.load('threads');
  });

  const manifestSummary = await timeSamples(sampleCount, async () => {
    await storage.threadLog.manifestSummary();
  });

  const readEventsWithMeta = {} as Record<keyof BucketTargets, LatencyStats>;
  const readFull = {} as Record<keyof BucketTargets, LatencyStats>;

  for (const bucket of ['small', 'median', 'large', 'max'] as const) {
    const tid = targets[bucket].id;
    readEventsWithMeta[bucket] = await timeSamples(sampleCount, async () => {
      storage.threadLog.forget();
      await storage.threadLog.readEventsWithMeta(tid);
    });

    readFull[bucket] = await timeSamples(sampleCount, async () => {
      storage.threadLog.forget();
      await storage.threadLog.read(tid);
    });
  }

  const readHistory = {} as Record<'median' | 'large' | 'max', LatencyStats>;

  for (const bucket of ['median', 'large', 'max'] as const) {
    const tid = targets[bucket].id;
    readHistory[bucket] = await timeSamples(sampleCount, async () => {
      storage.threadLog.forget();
      await storage.threadLog.readHistory(tid);
    });
  }

  // Warm cache hit on max thread
  storage.threadLog.forget();
  await storage.threadLog.read(targets.max.id);
  const readFullWarmMax = await timeSamples(sampleCount, async () => {
    await storage.threadLog.read(targets.max.id);
  });

  // Windowed turn read + turn summaries on max thread
  const turnStats = await sql.query<{max_turn: number | null}>(
    'select max(turn_num) as max_turn from thread_messages where account_id = $1 and thread_id = $2',
    [accountId, targets.max.id],
  );

  const midTurn = Math.max(
    1,
    Math.floor(Number(turnStats[0]?.max_turn ?? 1) / 2),
  );

  const readTurnWindowMax = await timeSamples(sampleCount, async () => {
    await storage.threadLog.readTurnWindow(targets.max.id, midTurn);
  });

  const listTurnSummariesMax = await timeSamples(sampleCount, async () => {
    await storage.threadLog.listTurnSummaries(targets.max.id, 0, 30);
  });

  const searchMessages = await timeSamples(sampleCount, async i => {
    await storage.threadLog.search({
      query: SEARCH_QUERIES[i % SEARCH_QUERIES.length]!,
      limit: 20,
    });
  });

  return {
    listThreads,
    manifestSummary,
    readEventsWithMeta,
    readHistory,
    readFull,
    readFullWarmMax,
    readTurnWindowMax,
    listTurnSummariesMax,
    searchMessages,
  };
}

// ---------------------------------------------------------------------------
// Scaling curve regression (power-law y = a * x^b in log-log space)
// ---------------------------------------------------------------------------
function fitPowerLaw(points: readonly {x: number; y: number}[]): {
  a: number;
  b: number;
  r2: number;
  predictXForY: (targetY: number) => number | null;
} | null {
  const valid = points.filter(p => p.x > 0 && p.y > 0);
  if (valid.length < 3) return null;

  const xs = valid.map(p => Math.log(p.x));
  const ys = valid.map(p => Math.log(p.y));
  const n = valid.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let den = 0;

  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }

  if (den === 0) return null;
  const b = num / den;
  const lnA = my - b * mx;
  const a = Math.exp(lnA);

  let ssRes = 0;
  let ssTot = 0;

  for (let i = 0; i < n; i++) {
    const pred = lnA + b * xs[i]!;
    ssRes += (ys[i]! - pred) ** 2;
    ssTot += (ys[i]! - my) ** 2;
  }

  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;

  return {
    a,
    b,
    r2,
    predictXForY: (targetY: number) => {
      if (b <= 0.01 || targetY <= 0) return null;

      return Math.exp((Math.log(targetY) - lnA) / b);
    },
  };
}

function buildMarkdownReport(
  records: readonly CheckpointRecord[],
  stopReason: string,
): string {
  const lines: string[] = [
    '# Database Scale Test Report',
    '',
    `- **Mode:** \`${mode}\` (\`sharedWriter=${mode === 'cloud'}\`)`,
    `- **Stop criteria:** \`${stopMetricPath} >= ${stopMs} ms\` OR \`dbSize >= ${maxGb} GiB\`${maxThreads ? ` OR \`threads >= ${maxThreads}\`` : ''}`,
    `- **Stopped because:** ${stopReason}`,
    `- **Samples per op:** ${samples}`,
    `- **Seed:** ${seed}`,
    '',
    '## Progression Summary (p95 latency in ms)',
    '',
    '| Threads | Messages | Events | DB MB | Cache Hit | listThreads | manifest | openEvents(p50/max) | readFull(p50/p95/max) | readWarm(max) | turnWin(max) | search |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: | :---: | ---: | ---: | ---: |',
  ];

  for (const r of records) {
    lines.push(
      `| ${r.counters.threads.toLocaleString()} | ${r.counters.messages.toLocaleString()} | ${r.counters.events.toLocaleString()} | ${r.dbSizeMB.toFixed(1)} | ${(r.cacheHitRatio * 100).toFixed(1)}% | ${r.ops.listThreads.p95Ms} | ${r.ops.manifestSummary.p95Ms} | ${r.ops.readEventsWithMeta.median.p95Ms} / ${r.ops.readEventsWithMeta.max.p95Ms} | ${r.ops.readFull.median.p95Ms} / ${r.ops.readFull.large.p95Ms} / ${r.ops.readFull.max.p95Ms} | ${r.ops.readFullWarmMax.p95Ms} | ${r.ops.readTurnWindowMax.p95Ms} | ${r.ops.searchMessages.p95Ms} |`,
    );
  }

  const last = records.at(-1);

  if (last) {
    lines.push(
      '',
      '## Final Storage Breakdown (MB)',
      '',
      '| Table | Total MB |',
      '| --- | ---: |',
    );

    for (const [tbl, mb] of Object.entries(last.tableSizesMB)) {
      lines.push(`| \`${tbl}\` | ${mb.toFixed(2)} |`);
    }
  }

  // Fit power-law models against DB size (MB) and thread count.
  const fitFullMax = fitPowerLaw(
    records.map(r => ({x: r.dbSizeMB, y: r.ops.readFull.max.p95Ms})),
  );

  const fitEventsMax = fitPowerLaw(
    records.map(r => ({x: r.dbSizeMB, y: r.ops.readEventsWithMeta.max.p95Ms})),
  );

  const fitList = fitPowerLaw(
    records.map(r => ({x: r.counters.threads, y: r.ops.listThreads.p95Ms})),
  );

  lines.push('', '## Scaling Model Projections', '');

  if (fitFullMax) {
    const crossMB = fitFullMax.predictXForY(stopMs);
    const crossLabel =
      crossMB && crossMB < 10_000 * 1024
        ? ` → projected ${stopMs}ms at **${(crossMB / 1024).toFixed(2)} GiB**`
        : crossMB
          ? ` → projected ${stopMs}ms at **>10,000 GiB**`
          : '';

    lines.push(
      `- \`readFull(max).p95\` vs DB MB: \`ms ≈ ${fitFullMax.a.toFixed(3)} · MB^${fitFullMax.b.toFixed(3)}\` (R²=${fitFullMax.r2.toFixed(3)})${crossLabel}`,
    );
  }

  if (fitEventsMax) {
    const crossMB = fitEventsMax.predictXForY(stopMs);
    const crossLabel =
      crossMB && crossMB < 10_000 * 1024
        ? ` → projected ${stopMs}ms at **${(crossMB / 1024).toFixed(2)} GiB**`
        : crossMB
          ? ` → projected ${stopMs}ms at **>10,000 GiB**`
          : '';

    lines.push(
      `- \`readEventsWithMeta(max).p95\` vs DB MB: \`ms ≈ ${fitEventsMax.a.toFixed(3)} · MB^${fitEventsMax.b.toFixed(3)}\` (R²=${fitEventsMax.r2.toFixed(3)})${crossLabel}`,
    );
  }

  if (fitList) {
    const crossThreads = fitList.predictXForY(stopMs);
    const crossLabel =
      crossThreads && crossThreads < 1e9
        ? ` → projected ${stopMs}ms at **${Math.round(crossThreads).toLocaleString()} threads**`
        : crossThreads
          ? ` → projected ${stopMs}ms at **>1B threads**`
          : '';

    lines.push(
      `- \`listThreads.p95\` vs Threads: \`ms ≈ ${fitList.a.toFixed(4)} · N^${fitList.b.toFixed(3)}\` (R²=${fitList.r2.toFixed(3)})${crossLabel}`,
    );
  }

  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Main runner
// ---------------------------------------------------------------------------
const CSV_HEADER = [
  'checkpoint',
  'threads',
  'messages',
  'events',
  'log_entries',
  'records',
  'memories',
  'org_events',
  'db_mb',
  'cache_hit_ratio',
  'max_thread_kb',
  'list_threads_p95_ms',
  'manifest_p95_ms',
  'open_events_p50_p95_ms',
  'open_events_max_p95_ms',
  'read_history_max_p95_ms',
  'read_full_small_p95_ms',
  'read_full_median_p95_ms',
  'read_full_large_p95_ms',
  'read_full_max_p95_ms',
  'read_warm_max_p95_ms',
  'read_turn_window_max_p95_ms',
  'list_turn_summaries_max_p95_ms',
  'search_messages_p95_ms',
  'host_rss_mb',
].join(',');

const jsonlPath = join(outDir, 'checkpoints.jsonl');
const csvPath = join(outDir, 'checkpoints.csv');
writeFileSync(csvPath, `${CSV_HEADER}\n`);

let pgUrl = values['pg-url']?.trim();
let stopCluster: (() => Promise<void>) | null = null;
let tempPgDir: string | null = null;

if (!pgUrl) {
  tempPgDir = join(outDir, 'pg-data');
  await clearStalePid(tempPgDir);
  const cluster = await startEmbeddedPostgres({
    databaseDir: tempPgDir,
    persistent: values['keep-db'],
  });

  pgUrl = cluster.url;
  stopCluster = cluster.stop;
}

const accountId = mode === 'cloud' ? 'bench_cloud_acct' : 'local';
const schema =
  values.schema?.trim() ||
  (values['pg-url'] ? `bench_scale_${Date.now().toString(36)}` : undefined);

const pool = new SharedPgPool(pgUrl, {
  max: 15,
  statementTimeoutMs: 120_000,
});

const records: CheckpointRecord[] = [];
let stopReason = 'Completed configured checkpoints';
let createdBenchSchema = false;

try {
  if (values['pg-url']) {
    const existingApi = await pool
      .forSchema('public')
      .query<{exists: boolean}>(
        "select exists (select 1 from information_schema.schemata where schema_name = 'memory_api') as exists",
      );

    if (existingApi[0]?.exists) {
      throw new Error(
        'Refusing to run --pg-url against a database that already has a `memory_api` schema ' +
          '(migrate() would repoint the shared memory_api views to benchmark tables). ' +
          'Use a dedicated empty benchmark database instead.',
      );
    }
  }

  const adminSql = pool.forSchema(schema, {createSchema: Boolean(schema)});
  const scopedSql =
    mode === 'cloud' || Boolean(values['pg-url'])
      ? pool.forAccount(accountId, schema, {createSchema: Boolean(schema)})
      : adminSql;

  if (schema && values['pg-url']) createdBenchSchema = true;
  await migrate(adminSql);

  const storage = pgStorage(scopedSql, {
    accountId,
    sharedWriter: mode === 'cloud',
  });

  const seeder = new IncrementalSeeder(scopedSql, accountId, seed);
  let checkpointIdx = 0;
  let fixedCursor = 0;
  let lastExplainGb = 0;

  console.error(
    `[bench-db-scale] mode=${mode} stopMs=${stopMs} maxGb=${maxGb}${maxThreads ? ` maxThreads=${maxThreads}` : ''} out=${outDir}`,
  );

  for (;;) {
    let targetThreads: number;

    if (fixedCursor < FIXED_CHECKPOINTS.length) {
      targetThreads = FIXED_CHECKPOINTS[fixedCursor++]!;
    } else {
      const prev = records.at(-1)!;
      const bytesPerThread =
        prev.dbSizeBytes / Math.max(1, prev.counters.threads);

      const maxStepByGb = Math.max(
        250,
        Math.floor((0.9 * GIB) / Math.max(1, bytesPerThread)),
      );

      const geomStep = Math.round(prev.counters.threads * 0.4);
      targetThreads = prev.counters.threads + Math.min(geomStep, maxStepByGb);
    }

    if (maxThreads !== null && targetThreads > maxThreads) {
      targetThreads = maxThreads;
    }

    checkpointIdx++;
    const seedStart = performance.now();
    await seeder.growTo(targetThreads);
    const seedElapsedSec =
      Math.round(((performance.now() - seedStart) / 1000) * 10) / 10;

    await adminSql.exec('analyze');

    const dbStats = await collectDbStats(adminSql);
    const targets = await selectBucketTargets(scopedSql, accountId);
    const ops = await runCheckpointBench(
      storage,
      scopedSql,
      accountId,
      targets,
      samples,
    );

    const dbSizeMB = Math.round((dbStats.dbSizeBytes / MIB) * 100) / 100;
    const dbGb = dbStats.dbSizeBytes / GIB;
    const mem = process.memoryUsage();

    const record: CheckpointRecord = {
      checkpoint: checkpointIdx,
      targetThreads,
      counters: {...seeder.counters},
      dbSizeBytes: dbStats.dbSizeBytes,
      dbSizeMB,
      cacheHitRatio: dbStats.cacheHitRatio,
      tableSizesMB: Object.fromEntries(
        dbStats.tables.map(t => [
          t.table,
          Math.round((t.totalBytes / MIB) * 100) / 100,
        ]),
      ),
      targets,
      seedElapsedSec,
      hostRssMB: Math.round(mem.rss / MIB),
      hostHeapMB: Math.round(mem.heapUsed / MIB),
      ops,
    };

    const metricVal = getMetricByPath(record, stopMetricPath);
    const hitLatency = metricVal >= stopMs;
    const hitSize = dbStats.dbSizeBytes >= maxDbBytes;
    const hitThreads = maxThreads !== null && targetThreads >= maxThreads;
    const isMilestone =
      targetThreads === 1 ||
      targetThreads === 1_116 ||
      Math.floor(dbGb) > lastExplainGb ||
      hitLatency ||
      hitSize ||
      hitThreads;

    if (isMilestone) {
      lastExplainGb = Math.floor(dbGb);
      record.explains = await captureExplains(
        scopedSql,
        accountId,
        targetThreads,
        targets.max.id,
      );
    }

    records.push(record);
    appendFileSync(jsonlPath, `${JSON.stringify(record)}\n`);
    appendFileSync(
      csvPath,
      [
        record.checkpoint,
        record.counters.threads,
        record.counters.messages,
        record.counters.events,
        record.counters.logEntries,
        record.counters.threads + record.counters.extraRecords,
        record.counters.memories,
        record.counters.orgEvents,
        record.dbSizeMB,
        record.cacheHitRatio,
        Math.round(targets.max.size / 1024),
        ops.listThreads.p95Ms,
        ops.manifestSummary.p95Ms,
        ops.readEventsWithMeta.median.p95Ms,
        ops.readEventsWithMeta.max.p95Ms,
        ops.readHistory.max.p95Ms,
        ops.readFull.small.p95Ms,
        ops.readFull.median.p95Ms,
        ops.readFull.large.p95Ms,
        ops.readFull.max.p95Ms,
        ops.readFullWarmMax.p95Ms,
        ops.readTurnWindowMax.p95Ms,
        ops.listTurnSummariesMax.p95Ms,
        ops.searchMessages.p95Ms,
        record.hostRssMB,
      ].join(',') + '\n',
    );

    console.error(
      `[cp ${String(checkpointIdx).padStart(2)}] threads=${String(targetThreads).padStart(6)} msgs=${String(record.counters.messages).padStart(8)} db=${dbSizeMB.toFixed(1).padStart(7)}MB ` +
        `list=${ops.listThreads.p95Ms}ms openMax=${ops.readEventsWithMeta.max.p95Ms}ms fullMax=${ops.readFull.max.p95Ms}ms turnWin=${ops.readTurnWindowMax.p95Ms}ms search=${ops.searchMessages.p95Ms}ms (seed ${seedElapsedSec}s)`,
    );

    if (hitLatency) {
      stopReason = `${stopMetricPath} reached ${metricVal} ms (>= ${stopMs} ms)`;
      break;
    }

    if (hitSize) {
      stopReason = `Database size reached ${dbGb.toFixed(2)} GiB (>= ${maxGb} GiB)`;
      break;
    }

    if (hitThreads) {
      stopReason = `Reached --max-threads=${maxThreads}`;
      break;
    }
  }

  const report = buildMarkdownReport(records, stopReason);
  writeFileSync(join(outDir, 'report.md'), report);
  console.log(report);
  console.error(`[bench-db-scale] Artifacts written to ${outDir}`);
} finally {
  if (createdBenchSchema && schema && !values['keep-db']) {
    await pool
      .forSchema('public')
      .exec(`drop schema if exists "${schema.replace(/"/g, '""')}" cascade`)
      .catch(() => {});
  }

  await pool.close().catch(() => {});
  if (stopCluster) await stopCluster().catch(() => {});

  if (tempPgDir && !values['keep-db']) {
    rmSync(tempPgDir, {recursive: true, force: true});
  }
}
