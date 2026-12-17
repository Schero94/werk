/**
 * Comprehensive benchmark of ALL Postgres database calls Loop makes on a large database
 * matching the realistic cloud distribution, ordered from slowest to fastest.
 *
 * Usage:
 *   pnpm --filter @n8n-loop/host bench:all-queries -- --threads 2000 --samples 5
 *   pnpm --filter @n8n-loop/host bench:all-queries -- --pg-url postgres://... --threads 2000
 */

import {createHash} from 'node:crypto';
import {mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {parseArgs} from 'node:util';

import type {MemoryScope} from '@n8n-loop/protocol';

import {openLocalPostgres} from '../src/data/pg/local-pg';
import {migrate} from '../src/data/pg/migrations';
import {pgIntArray, pgTextArray} from '../src/data/pg/pg-helpers';
import {PgMemoryStore} from '../src/data/pg/pg-memory-store';
import {PgOrgEventStore} from '../src/data/pg/pg-org-events';
import {PgDocuments, PgEntryLog, PgRecords} from '../src/data/pg/pg-records';
import {PgScratchpadStorage} from '../src/data/pg/pg-scratchpad-storage';
import {PgThreadLog} from '../src/data/pg/pg-thread-log';
import {SharedPgPool} from '../src/data/pg/server-sql';
import type {Sql} from '../src/data/pg/sql';
import {runMemorySql} from '../src/memory/memory-sql-tool';

const rawArgs = process.argv.slice(2);
const cliArgs = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

const {values} = parseArgs({
  args: cliArgs,
  allowPositionals: true,
  options: {
    threads: {type: 'string', default: '1116'},
    checkpoints: {type: 'string'},
    samples: {type: 'string', default: '5'},
    mode: {type: 'string', default: 'cloud'},
    'pg-url': {type: 'string'},
    out: {type: 'string'},
    'keep-db': {type: 'boolean', default: false},
  },
});

const CHECKPOINTS = values.checkpoints
  ? values.checkpoints
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isFinite(n) && n >= 10)
      .sort((a, b) => a - b)
  : [Math.max(10, Number(values.threads) || 1116)];

if (CHECKPOINTS.length === 0) {
  throw new Error(
    `Invalid --checkpoints value "${values.checkpoints}": provide one or more thread counts >= 10`,
  );
}

const SAMPLES = Math.max(3, Number(values.samples) || 5);
const MODE = values.mode === 'local' ? 'local' : 'cloud';
const PG_URL = values['pg-url'];
const OUT_DIR = values.out ?? join(tmpdir(), `loop-all-queries-${Date.now()}`);
const KEEP_DB = Boolean(values['keep-db']);

const ACCOUNT_ID = MODE === 'cloud' ? 'bench_cloud_acct' : 'local';

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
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
  'vacuum',
  'index',
  'latency',
  'migration',
  'cloudsql',
  'worktree',
  'webhook',
  'ingestor',
  'deployment',
  'oauth',
  'token',
  'refresh',
  'pipeline',
  'checkpoint',
  'buffer',
  'cache',
  'compaction',
  'journal',
  'thread',
  'billing',
  'invoice',
  'kubernetes',
  'terraform',
  'egress',
  'subnet',
  'replica',
  'timeout',
  'deadlock',
  'telemetry',
  'metric',
  'dashboard',
  'artifact',
  'sandbox',
  'permission',
  'schedule',
  'trigger',
  'scratchpad',
  'memory',
  'summary',
] as const;

function sha1Base64(s: string): string {
  return createHash('sha1').update(s).digest('base64');
}

function makeText(rng: Rng, targetBytes: number, prefix: string): string {
  const parts = [prefix];
  let len = prefix.length;

  while (len < targetBytes) {
    const w = rng.pick(VOCAB);
    parts.push(w);
    len += w.length + 1;
  }

  return parts.join(' ');
}

function pickMsgCount(rng: Rng): number {
  const r = rng.next();
  if (r < 0.5) return rng.int(10, 50);
  if (r < 0.85) return rng.int(51, 200);
  if (r < 0.97) return rng.int(201, 500);

  return rng.int(501, 1500);
}

interface BenchResult {
  name: string;
  store: string;
  kind: 'read' | 'write';
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  meanMs: number;
  notes?: string;
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );

  return sorted[Math.max(0, idx)]!;
}

async function bench(
  name: string,
  store: string,
  kind: 'read' | 'write',
  fn: () => Promise<void>,
  samples = SAMPLES,
  notes?: string,
): Promise<BenchResult> {
  try {
    // 1 warmup run
    await fn();
    const times: number[] = [];

    for (let i = 0; i < samples; i++) {
      const t0 = performance.now();
      await fn();
      times.push(performance.now() - t0);
    }

    const sorted = [...times].sort((a, b) => a - b);
    const sum = times.reduce((a, b) => a + b, 0);

    return {
      name,
      store,
      kind,
      minMs: Number(sorted[0]!.toFixed(2)),
      p50Ms: Number(pct(sorted, 50).toFixed(2)),
      p95Ms: Number(pct(sorted, 95).toFixed(2)),
      maxMs: Number(sorted[sorted.length - 1]!.toFixed(2)),
      meanMs: Number((sum / times.length).toFixed(2)),
      notes,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);

    return {
      name,
      store,
      kind,
      minMs: -1,
      p50Ms: -1,
      p95Ms: -1,
      maxMs: -1,
      meanMs: -1,
      notes: `ERROR: ${msg}`,
    };
  }
}

interface SeedState {
  rng: Rng;
  baseTime: number;
  projects: string[];
  initialized: boolean;
  threads: number;
  versionSeq: number;
  totalMsgs: number;
  totalEvents: number;
  totalLogs: number;
  totalMemories: number;
  totalOrgEvents: number;
}

function createSeedState(): SeedState {
  return {
    rng: new Rng(42),
    baseTime: Date.UTC(2026, 8, 1),
    projects: Array.from({length: 12}, (_, i) => `proj_${i + 1}`),
    initialized: false,
    threads: 0,
    versionSeq: 1,
    totalMsgs: 0,
    totalEvents: 0,
    totalLogs: 0,
    totalMemories: 0,
    totalOrgEvents: 0,
  };
}

async function seedUpTo(
  sql: Sql,
  accountId: string,
  state: SeedState,
  targetThreads: number,
) {
  const {rng, baseTime, projects} = state;

  if (!state.initialized) {
    // Seed projects + bots + documents + meta + scratchpads once
    await sql.transaction(async tx => {
      for (let i = 0; i < projects.length; i++) {
        await tx.query(
          `insert into records (account_id, kind, id, rev, pos, data)
           values ($1, 'projects', $2, 1, $3, $4::json)
           on conflict (account_id, kind, id) do nothing`,
          [
            accountId,
            projects[i]!,
            i + 1,
            JSON.stringify({
              id: projects[i],
              name: `Project ${i + 1}`,
              dirs: [],
            }),
          ],
        );
      }

      await tx.query(
        `insert into documents (account_id, name, body, version)
         values ($1, 'settings.json', $2, 1), ($1, 'auth.json', '{}', 1)
         on conflict (account_id, name) do nothing`,
        [accountId, JSON.stringify({theme: 'dark', model: 'claude-sonnet'})],
      );

      await tx.query(
        `insert into meta (account_id, key, value)
         values ($1, 'memories_table_migrated', '{"at":1}'::json)
         on conflict (account_id, key) do nothing`,
        [accountId],
      );
    });

    const scratchpad = new PgScratchpadStorage(sql, accountId);

    for (let p = 1; p <= 10; p++) {
      for (let e = 1; e <= 7; e++) {
        await scratchpad.upsertEntry({
          padId: `pad_${p}`,
          padTitle: `Pad ${p}`,
          key: `entry_${e}`,
          content: makeText(rng, 300, `Scratchpad ${p}/${e}:`),
          actor: 'bench',
        });
      }
    }

    state.initialized = true;
  }

  // Seed threads, messages, events in batches of 50
  const BATCH = 50;
  const INSERT_CHUNK = 500;

  for (let start = state.threads + 1; start <= targetThreads; start += BATCH) {
    const end = Math.min(targetThreads, start + BATCH - 1);
    const recIds: string[] = [];
    const recPos: number[] = [];
    const recData: string[] = [];
    const logTids: string[] = [];
    const logVers: number[] = [];
    const logSizes: number[] = [];
    const logEvCounts: number[] = [];

    const msgTids: string[] = [];
    const msgIdxs: number[] = [];
    const msgHashes: string[] = [];
    const msgBodies: string[] = [];
    const msgSearch: string[] = [];
    const msgTurns: number[] = [];
    const msgOccurred: number[] = [];

    const evtTids: string[] = [];
    const evtIdxs: number[] = [];
    const evtSeqs: number[] = [];
    const evtHashes: string[] = [];
    const evtBodies: string[] = [];

    for (let t = start; t <= end; t++) {
      const tid = `t_${String(t).padStart(6, '0')}`;
      const msgCount = pickMsgCount(rng);
      const evtCount = Math.max(2, Math.round(msgCount * 3.54));
      const createdAt = baseTime + t * 3_600_000;
      const updatedAt = createdAt + evtCount * 1000;
      const projectId = rng.pick(projects);
      let threadBytes = 0;
      let turnNum = 0;

      for (let m = 0; m < msgCount; m++) {
        const mod = m % 3;
        let searchText: string;
        let bodyObj: Record<string, unknown>;

        if (mod === 0) {
          turnNum++;
          const text = makeText(
            rng,
            rng.int(120, 450),
            `User turn ${turnNum}:`,
          );

          searchText = text;
          bodyObj = {role: 'user', content: text};
        } else if (mod === 1) {
          const text = makeText(
            rng,
            rng.int(500, 2800),
            `Assistant step ${m}:`,
          );

          searchText = text;
          bodyObj = {role: 'assistant', content: [{type: 'text', text}]};
        } else {
          const text = makeText(rng, rng.int(800, 4500), `Tool output ${m}:`);
          searchText = text;
          bodyObj = {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: `call_${t}_${m}`,
                toolName: 'read_file',
                output: {type: 'text', value: text},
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
        msgOccurred.push(updatedAt);
      }

      // Inject 1 rare needle in thread 42 for selective search tests
      if (t === 42 && msgSearch.length > 0) {
        const idx = msgSearch.length - 1;
        msgSearch[idx] = `${msgSearch[idx]} zephyr_quasar_needle_9941`;
      }

      for (let e = 0; e < evtCount; e++) {
        const bodyJson = JSON.stringify({
          seq: e,
          ts: createdAt + e * 1000,
          type: e % 4 === 0 ? 'assistant.delta' : 'tool.output',
          text: makeText(rng, rng.int(120, 700), `ev ${e}`),
        });

        threadBytes += bodyJson.length;
        evtTids.push(tid);
        evtIdxs.push(e);
        evtSeqs.push(e);
        evtHashes.push(sha1Base64(bodyJson));
        evtBodies.push(bodyJson);
      }

      recIds.push(tid);
      recPos.push(t);
      recData.push(
        JSON.stringify({
          id: tid,
          projectId,
          title: `Thread ${t}: ${rng.pick(VOCAB)} ${rng.pick(VOCAB)}`,
          visibility: 'org',
          createdAt,
          updatedAt: createdAt + evtCount * 1000,
        }),
      );

      logTids.push(tid);
      logVers.push(state.versionSeq++);
      logSizes.push(threadBytes);
      logEvCounts.push(evtCount);

      state.totalMsgs += msgCount;
      state.totalEvents += evtCount;
    }

    await sql.transaction(async tx => {
      await tx.query(
        `insert into records (account_id, kind, id, rev, pos, data)
         select $1, 'threads', u.id, 1, u.pos, u.data::json
         from unnest($2::text[], $3::bigint[], $4::text[]) as u(id, pos, data)`,
        [
          accountId,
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

      const hasMsgMeta =
        (
          await tx.query<{ok: number}>(
            `select 1 as ok from information_schema.columns
             where table_schema = current_schema() and table_name = 'thread_messages' and column_name = 'occurred_at'`,
          )
        ).length > 0;

      if (hasEventCount) {
        await tx.query(
          `insert into thread_logs (account_id, thread_id, version, journal_version, size, event_count)
           select $1, u.tid, u.ver, 0, u.sz, u.ev_cnt
           from unnest($2::text[], $3::bigint[], $4::bigint[], $5::int[]) as u(tid, ver, sz, ev_cnt)`,
          [
            accountId,
            pgTextArray(logTids),
            pgIntArray(logVers),
            pgIntArray(logSizes),
            pgIntArray(logEvCounts),
          ],
        );
      } else {
        await tx.query(
          `insert into thread_logs (account_id, thread_id, version, journal_version, size)
           select $1, u.tid, u.ver, 0, u.sz
           from unnest($2::text[], $3::bigint[], $4::bigint[]) as u(tid, ver, sz)`,
          [
            accountId,
            pgTextArray(logTids),
            pgIntArray(logVers),
            pgIntArray(logSizes),
          ],
        );
      }

      for (let i = 0; i < msgTids.length; i += INSERT_CHUNK) {
        const j = i + INSERT_CHUNK;

        if (hasMsgMeta) {
          await tx.query(
            `insert into thread_messages (account_id, thread_id, idx, hash, body, search_text, turn_num, occurred_at, visibility)
             select $1, u.tid, u.idx, u.hash, u.body::json, u.search_text, u.turn_num, u.occ, 'org'
             from unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::text[], $7::int[], $8::bigint[])
               as u(tid, idx, hash, body, search_text, turn_num, occ)`,
            [
              accountId,
              pgTextArray(msgTids.slice(i, j)),
              pgIntArray(msgIdxs.slice(i, j)),
              pgTextArray(msgHashes.slice(i, j)),
              pgTextArray(msgBodies.slice(i, j)),
              pgTextArray(msgSearch.slice(i, j)),
              pgIntArray(msgTurns.slice(i, j)),
              pgIntArray(msgOccurred.slice(i, j)),
            ],
          );
        } else {
          await tx.query(
            `insert into thread_messages (account_id, thread_id, idx, hash, body, search_text, turn_num)
             select $1, u.tid, u.idx, u.hash, u.body::json, u.search_text, u.turn_num
             from unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::text[], $7::int[])
               as u(tid, idx, hash, body, search_text, turn_num)`,
            [
              accountId,
              pgTextArray(msgTids.slice(i, j)),
              pgIntArray(msgIdxs.slice(i, j)),
              pgTextArray(msgHashes.slice(i, j)),
              pgTextArray(msgBodies.slice(i, j)),
              pgTextArray(msgSearch.slice(i, j)),
              pgIntArray(msgTurns.slice(i, j)),
            ],
          );
        }
      }

      for (let i = 0; i < evtTids.length; i += INSERT_CHUNK) {
        const j = i + INSERT_CHUNK;
        await tx.query(
          `insert into thread_events (account_id, thread_id, idx, hash, body, seq)
           select $1, u.tid, u.idx, u.hash, u.body::json, u.seq
           from unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::int[])
             as u(tid, idx, hash, body, seq)`,
          [
            accountId,
            pgTextArray(evtTids.slice(i, j)),
            pgIntArray(evtIdxs.slice(i, j)),
            pgTextArray(evtHashes.slice(i, j)),
            pgTextArray(evtBodies.slice(i, j)),
            pgIntArray(evtSeqs.slice(i, j)),
          ],
        );
      }
    });

    if (end % 2000 === 0 || end === targetThreads) {
      console.log(
        `[bench-all-queries] seeded ${end}/${targetThreads} threads (${state.totalMsgs} msgs, ${state.totalEvents} events)...`,
      );
    }
  }

  state.threads = targetThreads;

  // Seed log_entries (~296.56 per thread across 10 streams)
  const targetLogs = Math.round(targetThreads * 296.56);
  const streams = [
    'usage/2026-07.jsonl',
    'usage/2026-08.jsonl',
    'usage/2026-09.jsonl',
    'usage/2026-10.jsonl',
    'usage/2026-11.jsonl',
    'usage/2026-12.jsonl',
    'memory/changes.jsonl',
    'audit/2026-10.jsonl',
    'audit/2026-11.jsonl',
    'audit/2026-12.jsonl',
  ];

  const LOG_CHUNK = 2000;

  for (let i = state.totalLogs; i < targetLogs; i += LOG_CHUNK) {
    const count = Math.min(LOG_CHUNK, targetLogs - i);
    const st: string[] = [];
    const entries: string[] = [];

    for (let k = 0; k < count; k++) {
      const idx = i + k;
      st.push(streams[idx % streams.length]!);
      entries.push(
        JSON.stringify({
          ts: baseTime + idx * 1000,
          model: 'claude-sonnet',
          inputTokens: 1200 + (idx % 5000),
          outputTokens: 300 + (idx % 1000),
        }),
      );
    }

    await sql.query(
      `insert into log_entries (account_id, stream, entry)
       select $1, u.st, u.entry::json from unnest($2::text[], $3::text[]) as u(st, entry)`,
      [accountId, pgTextArray(st), pgTextArray(entries)],
    );

    if ((i + count) % 1_000_000 < LOG_CHUNK || i + count === targetLogs) {
      console.log(
        `[bench-all-queries] seeded ${i + count}/${targetLogs} log_entries...`,
      );
    }
  }

  state.totalLogs = targetLogs;

  // Seed memories (~0.37 per thread)
  const targetMemories = Math.max(50, Math.round(targetThreads * 0.37));
  const scopes = [
    'user',
    'repo:github.com/acme/loop',
    'repo:github.com/acme/cloud',
    'org',
  ];

  const memCount = targetMemories - state.totalMemories;

  if (memCount > 0) {
    const memRows = Array.from({length: memCount}, (_, k) => {
      const i = state.totalMemories + k;
      const id = `mem_${String(i + 1).padStart(5, '0')}`;
      const scopeKey = scopes[i % scopes.length]!;
      const topic = rng.pick(VOCAB);
      const text = makeText(rng, 240, `Durable memory ${i + 1}:`);
      const updatedAt = baseTime + i * 60_000;
      const scopeObj =
        scopeKey === 'user'
          ? {kind: 'user'}
          : scopeKey === 'org'
            ? {kind: 'org'}
            : {kind: 'repo', remote: scopeKey.slice(5)};

      return {
        id,
        scopeKey,
        topic,
        updatedAt,
        text,
        pinned: i % 10 === 0,
        data: JSON.stringify({
          id,
          scope: scopeObj,
          topic,
          text,
          status: 'active',
          pinned: i % 10 === 0,
          version: 1,
          updatedAt,
          visibility: 'org',
        }),
      };
    });

    await sql.query(
      `insert into memories (
         account_id, id, scope_key, topic, status, pinned, updated_at, data, search_text, visibility, occurred_at
       )
       select $1, u.id, u.sk, u.topic, 'active', u.pin, u.ua, u.data::json, u.st, 'org', u.ua
       from unnest($2::text[], $3::text[], $4::text[], $5::boolean[], $6::bigint[], $7::text[], $8::text[])
         as u(id, sk, topic, pin, ua, data, st)`,
      [
        accountId,
        pgTextArray(memRows.map(r => r.id)),
        pgTextArray(memRows.map(r => r.scopeKey)),
        pgTextArray(memRows.map(r => r.topic)),
        `{${memRows.map(r => (r.pinned ? 'true' : 'false')).join(',')}}`,
        pgIntArray(memRows.map(r => r.updatedAt)),
        pgTextArray(memRows.map(r => r.data)),
        pgTextArray(memRows.map(r => r.text)),
      ],
    );

    state.totalMemories = targetMemories;
  }

  // Seed org_events (~0.36 per thread)
  const targetOrgEvents = Math.max(1, Math.round(targetThreads * 0.36));
  const oeCount = targetOrgEvents - state.totalOrgEvents;

  if (oeCount > 0) {
    const oeRows = Array.from({length: oeCount}, (_, k) => {
      const i = state.totalOrgEvents + k;

      return {
        id: `oe_${String(i + 1).padStart(5, '0')}`,
        extId: `t_${String(i + 1).padStart(6, '0')}`,
        title: `Session summary ${i + 1}: ${rng.pick(VOCAB)}`,
        body: makeText(rng, 450, `Summary ${i + 1}:`),
        ts: baseTime + i * 3600_000,
      };
    });

    await sql.query(
      `insert into org_events (
         account_id, id, source_type, external_id, visibility, title, body, occurred_at, ingested_at, metadata
       )
       select $1, u.id, 'session_summary', u.ext, 'org', u.title, u.body, u.ts, u.ts, '{}'::json
       from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::bigint[]) as u(id, ext, title, body, ts)`,
      [
        accountId,
        pgTextArray(oeRows.map(r => r.id)),
        pgTextArray(oeRows.map(r => r.extId)),
        pgTextArray(oeRows.map(r => r.title)),
        pgTextArray(oeRows.map(r => r.body)),
        pgIntArray(oeRows.map(r => r.ts)),
      ],
    );

    state.totalOrgEvents = targetOrgEvents;
  }

  await sql.exec('analyze');

  const sizeRow = await sql.query<{mb: string}>(
    'select round(pg_database_size(current_database()) / 1048576.0, 2)::text as mb',
  );

  return {
    threads: state.threads,
    messages: state.totalMsgs,
    events: state.totalEvents,
    logEntries: state.totalLogs,
    memories: state.totalMemories,
    orgEvents: state.totalOrgEvents,
    dbSizeMB: Number(sizeRow[0]!.mb),
  };
}

async function main() {
  mkdirSync(OUT_DIR, {recursive: true});
  const pgDir = join(OUT_DIR, 'pgdata');
  let localPg: Awaited<ReturnType<typeof openLocalPostgres>> | undefined;
  let sharedPool: SharedPgPool | undefined;
  let benchSchema: string | undefined;
  let adminSql: Sql;
  let scopedSql: Sql;

  try {
    if (PG_URL) {
      sharedPool = new SharedPgPool(PG_URL, {
        max: 15,
        statementTimeoutMs: 60_000,
      });

      const probeSql = sharedPool.forSchema('public');
      const existingApi = await probeSql.query<{exists: boolean}>(
        "select exists (select 1 from information_schema.schemata where schema_name = 'memory_api') as exists",
      );

      if (existingApi[0]?.exists) {
        throw new Error(
          'Refusing to run --pg-url against a database that already has a `memory_api` schema ' +
            '(migrate() would repoint the shared memory_api views to benchmark tables). ' +
            'Use a dedicated empty benchmark database instead.',
        );
      }

      benchSchema = `bench_all_${Date.now()}`;
      adminSql = sharedPool.forSchema(benchSchema, {createSchema: true});
      await migrate(adminSql);
      scopedSql = sharedPool.forAccount(ACCOUNT_ID, benchSchema);
    } else {
      delete process.env.N8N_LOOP_LOCAL_PG_URL;
      mkdirSync(pgDir, {recursive: true});
      localPg = await openLocalPostgres(pgDir);
      adminSql = localPg;
      await migrate(adminSql);
      scopedSql = adminSql;
    }

    const seedState = createSeedState();
    const checkpointReports: Array<{
      stats: Awaited<ReturnType<typeof seedUpTo>>;
      results: BenchResult[];
    }> = [];

    // Stores
    const records = new PgRecords(scopedSql, ACCOUNT_ID);
    const documents = new PgDocuments(
      scopedSql,
      undefined,
      ACCOUNT_ID,
      MODE === 'cloud',
    );

    const logs = new PgEntryLog(scopedSql, ACCOUNT_ID);
    const threadLog = new PgThreadLog(
      scopedSql,
      undefined,
      ACCOUNT_ID,
      MODE === 'cloud',
    );

    const memoryStore = new PgMemoryStore(
      scopedSql,
      documents,
      logs,
      ACCOUNT_ID,
    );

    const scratchpad = new PgScratchpadStorage(scopedSql, ACCOUNT_ID);
    const orgEvents = new PgOrgEventStore(scopedSql, ACCOUNT_ID);

    const scopes: MemoryScope[] = [
      {kind: 'user'},
      {kind: 'repo', remote: 'github.com/acme/loop'},
    ];

    let revCounter = 2;

    for (const targetThreads of CHECKPOINTS) {
      console.log(
        `\n[bench-all-queries] === Checkpoint ${targetThreads.toLocaleString()} threads (mode=${MODE}, samples=${SAMPLES}) ===`,
      );

      const tSeed = performance.now();
      const stats = await seedUpTo(
        scopedSql,
        ACCOUNT_ID,
        seedState,
        targetThreads,
      );

      console.log(
        `[bench-all-queries] Seeded to ${targetThreads.toLocaleString()} in ${((performance.now() - tSeed) / 1000).toFixed(1)}s: ` +
          `db=${stats.dbSizeMB}MB msgs=${stats.messages} events=${stats.events} logs=${stats.logEntries}`,
      );

      // Find median and max thread IDs
      const threadOrder = await scopedSql.query<{
        thread_id: string;
        size_text: string;
      }>(
        `select thread_id, size::text as size_text
         from thread_logs where account_id = $1
         order by thread_logs.size asc, thread_id asc`,
        [ACCOUNT_ID],
      );

      const medianTid =
        threadOrder[Math.floor(threadOrder.length * 0.5)]!.thread_id;

      const maxTid = threadOrder[threadOrder.length - 1]!.thread_id;
      const maxKb = Math.round(
        Number(threadOrder[threadOrder.length - 1]!.size_text) / 1024,
      );

      const results: BenchResult[] = [];

      // --- PgRecords ---
      results.push(
        await bench(
          'PgRecords.load("threads")',
          'PgRecords',
          'read',
          async () => {
            await records.load('threads');
          },
        ),
      );

      results.push(
        await bench(
          'PgRecords.collectionVersion("threads")',
          'PgRecords',
          'read',
          async () => {
            await records.collectionVersion('threads');
          },
        ),
      );

      results.push(
        await bench('PgRecords.tombstones()', 'PgRecords', 'read', async () => {
          await records.tombstones();
        }),
      );

      results.push(
        await bench(
          'PgRecords.write(put 1 thread)',
          'PgRecords',
          'write',
          async () => {
            await records.write({
              threads: {
                put: [
                  {
                    id: 't_bench_write',
                    rev: revCounter++,
                    projectId: 'proj_1',
                    title: 'Bench write thread',
                    visibility: 'org',
                    updatedAt: Date.now(),
                  },
                ],
                delete: [],
              },
            });
          },
        ),
      );

      // --- PgDocuments ---
      results.push(
        await bench(
          'PgDocuments.read("settings.json")',
          'PgDocuments',
          'read',
          async () => {
            await documents.read('settings.json');
          },
        ),
      );

      results.push(
        await bench('PgDocuments.names()', 'PgDocuments', 'read', async () => {
          await documents.names();
        }),
      );

      // --- PgEntryLog ---
      results.push(
        await bench(
          'PgEntryLog.streams("usage/")',
          'PgEntryLog',
          'read',
          async () => {
            await logs.streams('usage/');
          },
        ),
      );

      results.push(
        await bench(
          'PgEntryLog.read("usage/2026-12.jsonl")',
          'PgEntryLog',
          'read',
          async () => {
            await logs.read('usage/2026-12.jsonl');
          },
        ),
      );

      results.push(
        await bench(
          'PgEntryLog.append(1 entry)',
          'PgEntryLog',
          'write',
          async () => {
            await logs.append('usage/bench.jsonl', [
              {ts: Date.now(), tokens: 100},
            ]);
          },
        ),
      );

      // --- PgThreadLog ---
      results.push(
        await bench(
          'PgThreadLog.manifestSummary()',
          'PgThreadLog',
          'read',
          async () => {
            await threadLog.manifestSummary();
          },
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.journalIds()',
          'PgThreadLog',
          'read',
          async () => {
            await threadLog.journalIds();
          },
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.read(max, cold)',
          'PgThreadLog',
          'read',
          async () => {
            threadLog.forget();
            await threadLog.read(maxTid);
          },
          SAMPLES,
          `max=${maxKb}KB`,
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.read(median, cold)',
          'PgThreadLog',
          'read',
          async () => {
            threadLog.forget();
            await threadLog.read(medianTid);
          },
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.readEventsWithMeta(max)',
          'PgThreadLog',
          'read',
          async () => {
            threadLog.forget();
            await threadLog.readEventsWithMeta(maxTid);
          },
          SAMPLES,
          `max=${maxKb}KB`,
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.readHistory(max)',
          'PgThreadLog',
          'read',
          async () => {
            threadLog.forget();
            await threadLog.readHistory(maxTid);
          },
          SAMPLES,
          `max=${maxKb}KB`,
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.readTurnWindow(max, turn 1)',
          'PgThreadLog',
          'read',
          async () => {
            await threadLog.readTurnWindow(maxTid, 1);
          },
          SAMPLES,
          `max=${maxKb}KB`,
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.listTurnSummaries(max)',
          'PgThreadLog',
          'read',
          async () => {
            await threadLog.listTurnSummaries(maxTid, 0, 30);
          },
          SAMPLES,
          `max=${maxKb}KB`,
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.search(common terms)',
          'PgThreadLog',
          'read',
          async () => {
            await threadLog.search({query: 'postgres vacuum', limit: 20});
          },
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.search(rare needle)',
          'PgThreadLog',
          'read',
          async () => {
            await threadLog.search({
              query: 'zephyr_quasar_needle_9941',
              limit: 20,
            });
          },
        ),
      );

      results.push(
        await bench(
          'PgThreadLog.search(OR fallback)',
          'PgThreadLog',
          'read',
          async () => {
            await threadLog.search({
              query: 'postgres vacuum nonexistent_xyz_999',
              limit: 20,
            });
          },
        ),
      );

      // --- PgMemoryStore ---
      results.push(
        await bench(
          'PgMemoryStore.find(scopes, no text)',
          'PgMemoryStore',
          'read',
          async () => {
            await memoryStore.find({scopes, limit: 50});
          },
        ),
      );

      results.push(
        await bench(
          'PgMemoryStore.find(scopes + FTS)',
          'PgMemoryStore',
          'read',
          async () => {
            await memoryStore.find({
              scopes,
              text: 'postgres vacuum',
              limit: 20,
            });
          },
        ),
      );

      results.push(
        await bench(
          'PgMemoryStore.scopes()',
          'PgMemoryStore',
          'read',
          async () => {
            await memoryStore.scopes();
          },
        ),
      );

      results.push(
        await bench(
          'PgMemoryStore.proposals()',
          'PgMemoryStore',
          'read',
          async () => {
            await memoryStore.proposals(scopes);
          },
        ),
      );

      // --- PgScratchpadStorage ---
      results.push(
        await bench(
          'PgScratchpadStorage.listPads()',
          'PgScratchpad',
          'read',
          async () => {
            await scratchpad.listPads();
          },
        ),
      );

      results.push(
        await bench(
          'PgScratchpadStorage.readEntries(pad_1)',
          'PgScratchpad',
          'read',
          async () => {
            await scratchpad.readEntries({padId: 'pad_1', limit: 50});
          },
        ),
      );

      results.push(
        await bench(
          'PgScratchpadStorage.snapshot()',
          'PgScratchpad',
          'read',
          async () => {
            await scratchpad.snapshot();
          },
        ),
      );

      // --- PgOrgEventStore ---
      results.push(
        await bench(
          'PgOrgEventStore.upsert(1 event)',
          'PgOrgEventStore',
          'write',
          async () => {
            await orgEvents.upsert({
              sourceType: 'session_summary',
              externalId: 'bench_oe_1',
              title: 'Bench summary',
              body: 'Updated bench summary body',
              occurredAt: Date.now(),
            });
          },
        ),
      );

      // --- query_memory (memory_api views) ---
      results.push(
        await bench(
          'query_memory: events(session_summary ORDER BY occurred_at)',
          'query_memory',
          'read',
          async () => {
            await runMemorySql(
              {sql: scopedSql, accountId: ACCOUNT_ID, visibilities: ['org']},
              "select id, title, occurred_iso from events where source_type = 'session_summary' order by occurred_at desc limit 20",
            );
          },
        ),
      );

      results.push(
        await bench(
          'query_memory: events(FTS common terms ORDER BY occurred_at DESC)',
          'query_memory',
          'read',
          async () => {
            await runMemorySql(
              {sql: scopedSql, accountId: ACCOUNT_ID, visibilities: ['org']},
              "select id, source_type, container_id, turn_num, left(body, 200) from events where search_tsv @@ websearch_to_tsquery('english', 'postgres vacuum') order by occurred_at desc limit 20",
            );
          },
        ),
      );

      results.push(
        await bench(
          'query_memory: events(FTS rare needle)',
          'query_memory',
          'read',
          async () => {
            await runMemorySql(
              {sql: scopedSql, accountId: ACCOUNT_ID, visibilities: ['org']},
              "select id, source_type, container_id, turn_num, left(body, 200) from events where search_tsv @@ websearch_to_tsquery('english', 'zephyr_quasar_needle_9941') limit 20",
            );
          },
        ),
      );

      results.push(
        await bench(
          'query_memory: events(thread turn window)',
          'query_memory',
          'read',
          async () => {
            await runMemorySql(
              {sql: scopedSql, accountId: ACCOUNT_ID, visibilities: ['org']},
              `select seq, role, left(body, 200) from events where source_type = 'thread' and container_id = '${maxTid}' and turn_num between 1 and 5 order by seq`,
            );
          },
        ),
      );

      results.push(
        await bench(
          'query_memory: memories(FTS)',
          'query_memory',
          'read',
          async () => {
            await runMemorySql(
              {sql: scopedSql, accountId: ACCOUNT_ID, visibilities: ['org']},
              "select id, topic, text from memories where search_tsv @@ websearch_to_tsquery('english', 'postgres vacuum') order by occurred_at desc limit 20",
            );
          },
        ),
      );

      // Sort slowest to fastest by p95Ms (errors first)
      results.sort((a, b) => {
        const av = a.p95Ms < 0 ? Number.POSITIVE_INFINITY : a.p95Ms;
        const bv = b.p95Ms < 0 ? Number.POSITIVE_INFINITY : b.p95Ms;

        return bv - av;
      });

      checkpointReports.push({stats, results});
      const top5 = results
        .slice(0, 5)
        .map(r => `${r.name}=${r.p95Ms < 0 ? 'ERR' : `${r.p95Ms}ms`}`)
        .join(' | ');

      console.log(`[bench-all-queries] @${targetThreads} top5 p95: ${top5}`);
      writeFileSync(
        join(OUT_DIR, 'results.json'),
        JSON.stringify({checkpoints: checkpointReports}, null, 2),
      );
    }

    // Build side-by-side scaling report across all checkpoints
    const lastReport = checkpointReports[checkpointReports.length - 1]!;
    const headerCols = checkpointReports.map(
      c =>
        `${c.stats.threads.toLocaleString()}t (${(c.stats.dbSizeMB / 1024).toFixed(1)}GB)`,
    );

    const lines: string[] = [
      `# Loop Database Calls Scaling (p95 ms, Slowest → Fastest at ${lastReport.stats.threads.toLocaleString()} threads)`,
      '',
      ...checkpointReports.map(
        c =>
          `- **${c.stats.threads.toLocaleString()} threads:** ${(c.stats.dbSizeMB / 1024).toFixed(2)} GB (${c.stats.messages.toLocaleString()} msgs, ${c.stats.events.toLocaleString()} events, ${c.stats.logEntries.toLocaleString()} logs, ${c.stats.memories} memories, ${c.stats.orgEvents} org_events)`,
      ),
      '',
      `| Rank | Call | ${headerCols.join(' | ')} |`,
      `| ---: | --- | ${headerCols.map(() => '---:').join(' | ')} |`,
    ];

    lastReport.results.forEach((r, i) => {
      const cells = checkpointReports.map(c => {
        const match = c.results.find(x => x.name === r.name);
        if (!match) return '—';

        return match.p95Ms < 0
          ? `ERR (${match.notes?.slice(0, 24) ?? ''})`
          : `${match.p95Ms} ms`;
      });

      lines.push(`| ${i + 1} | \`${r.name}\` | ${cells.join(' | ')} |`);
    });

    const md = `${lines.join('\n')}\n`;
    writeFileSync(
      join(OUT_DIR, 'results.json'),
      JSON.stringify({checkpoints: checkpointReports}, null, 2),
    );

    writeFileSync(join(OUT_DIR, 'report.md'), md);
    console.log('\n' + md);
    console.log(`[bench-all-queries] Saved to ${OUT_DIR}`);
  } finally {
    if (PG_URL && !KEEP_DB && benchSchema && sharedPool) {
      await sharedPool
        .forSchema('public')
        .exec(
          `drop schema if exists "${benchSchema.replace(/"/g, '""')}" cascade`,
        )
        .catch(() => {});
    }

    if (sharedPool) await sharedPool.close().catch(() => {});
    if (localPg) await localPg.close().catch(() => {});

    if (!KEEP_DB && !PG_URL) {
      rmSync(pgDir, {recursive: true, force: true});
    }
  }
}

void main();
