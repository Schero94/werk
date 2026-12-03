import {fail, ok, toolFromDef, type Tool} from '@n8n-loop/core';
import {z} from 'zod';

import type {Sql} from '../data/pg/sql';

const MAX_ROWS = 100;
const MAX_OUTPUT_CHARS = 12_000;
const STATEMENT_TIMEOUT_MS = 3_000;

/**
 * Only these two views are exposed to the agent SQL tool:
 * - `memories`: curated durable facts/preferences (backed by permanent `memory_entries_view` + RLS)
 * - `events`: unified log of Loop thread messages + external org events (backed by permanent `memory_events_view` + RLS)
 *
 * Everything else (settings/documents, leases, tombstones, raw tables, pg_catalog) is off-limits.
 */
const ALLOWED_RELATIONS = new Set(['memories', 'events']);

/** Patterns that should never appear in a read-only SELECT/WITH query. */
const FORBIDDEN_SQL =
  /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|call|do|execute|prepare|deallocate|listen|notify|set|reset|show|lock|vacuum|analyze|cluster|reindex|comment|security|pg_sleep|pg_read_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|dblink|current_setting|set_config)\b/i;

export interface MemorySqlTelemetry {
  elapsedMs: number;
  rows: number;
  truncated: boolean;
  ok: boolean;
  error?: string;
}

export interface MemorySqlOptions {
  /** Postgres handle to execute read-only queries against. */
  sql: Sql;
  /** Account id for RLS (`set_config('app.account_id', ..., true)`). Default `'local'`. */
  accountId?: string;
  /**
   * Optional allowed visibility tags (e.g. `['org', 'team:agent']`).
   * Enforced at the Postgres layer via `set_config('app.visibilities', ..., true)` + RLS policies.
   */
  visibilities?: readonly string[];
  /** Statement timeout in ms (default 3000). */
  timeoutMs?: number;
  /** Optional hook for lightweight query telemetry (latency, 0-row rate, SQL error rate). */
  onQuery?: (stats: MemorySqlTelemetry) => void;
}

export interface MemorySqlResult {
  rows: Record<string, unknown>[];
  truncated: boolean;
  elapsedMs: number;
}

/**
 * Validates that `query` is a single read-only SELECT / WITH statement touching only the
 * allowlisted `memories` and `events` relations (plus CTE names defined in the same query).
 */
export function validateMemorySql(query: string): string | null {
  const trimmed = query.trim().replace(/;+\s*$/, '');
  if (!trimmed) return 'Query is empty.';

  // Strip string literals and comments before structural checks so text inside quotes doesn't trip guards.
  const withoutComments = trimmed
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');

  const withoutStrings = withoutComments.replace(/'(?:''|[^'])*'/g, "''");

  // Reject multiple statements.
  if (withoutStrings.includes(';')) {
    return 'Only a single SELECT/WITH statement is allowed (no semicolons).';
  }

  if (!/^\s*(select|with)\b/i.test(withoutStrings)) {
    return 'Query must start with SELECT or WITH.';
  }

  const forbidden = withoutStrings.match(FORBIDDEN_SQL);

  if (forbidden) {
    return `Forbidden keyword or function in read-only SQL: ${forbidden[0]}`;
  }

  // Collect CTE names declared in WITH clauses so they pass the table allowlist check.
  const cteNames = new Set<string>();
  const cteRe =
    /\b(?:with|,)\s*(?:recursive\s+)?([a-z_][a-z0-9_]*)\s*(?:\([^)]*\))?\s+as\s*\(/gi;

  for (const m of withoutStrings.matchAll(cteRe)) {
    if (m[1]) cteNames.add(m[1].toLowerCase());
  }

  // Check every FROM / JOIN target (ignoring subqueries starting with `(` and function calls like unnest(...)).
  const fromRe = /\b(?:from|join)\s+([a-z_][a-z0-9_."]*)/gi;

  for (const m of withoutStrings.matchAll(fromRe)) {
    const raw = (m[1] ?? '').replace(/"/g, '').toLowerCase();
    if (!raw || raw === 'lateral' || raw === 'only') continue;
    const afterIdx = (m.index ?? 0) + m[0].length;
    const nextChar = withoutStrings.slice(afterIdx).trimStart()[0];
    if (nextChar === '(') continue;

    if (raw.includes('.')) {
      return `Schema-qualified relation "${raw}" is not allowed. Query only: ${[...ALLOWED_RELATIONS].join(', ')}.`;
    }

    if (!ALLOWED_RELATIONS.has(raw) && !cteNames.has(raw)) {
      return `Relation "${raw}" is not allowed. Query only: ${[...ALLOWED_RELATIONS].join(', ')}.`;
    }
  }

  return null;
}

/**
 * Rewrites bare `FROM memories` / `JOIN memories` and `FROM events` / `JOIN events` references
 * (outside string literals, comments, and CTE definitions) to the permanent RLS-enforced views
 * `memory_entries_view` and `memory_events_view`. Zero per-query DDL.
 */
export function rewriteRelationNames(query: string): string {
  const withoutComments = query
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');

  const withoutStrings = withoutComments.replace(/'(?:''|[^'])*'/g, "''");

  const cteNames = new Set<string>();
  const cteRe =
    /\b(?:with|,)\s*(?:recursive\s+)?([a-z_][a-z0-9_]*)\s*(?:\([^)]*\))?\s+as\s*\(/gi;

  for (const m of withoutStrings.matchAll(cteRe)) {
    if (m[1]) cteNames.add(m[1].toLowerCase());
  }

  // Split by single-quoted string literals so we never rewrite text inside quotes.
  const parts = query.split(/('(?:''|[^'])*')/g);

  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // string literal

      return part.replace(
        /(\b(?:from|join)\s+)("?)(memories|events)\2(?=\s|$|,|\)|;)/gi,
        (full, prefix: string, _q: string, name: string) => {
          const lower = name.toLowerCase();
          if (cteNames.has(lower)) return full;

          return lower === 'memories'
            ? `${prefix}memory_entries_view`
            : `${prefix}memory_events_view`;
        },
      );
    })
    .join('');
}

/**
 * Executes a validated read-only SQL query inside a `READ ONLY` Postgres transaction with
 * `statement_timeout`, RLS `app.account_id`, and ACL `app.visibilities` against the permanent
 * `memory_entries_view` (`memories`) and `memory_events_view` (`events`) views.
 */
export async function runMemorySql(
  opts: MemorySqlOptions,
  rawQuery: string,
): Promise<MemorySqlResult> {
  const err = validateMemorySql(rawQuery);
  if (err) throw new Error(err);

  const cleaned = rewriteRelationNames(rawQuery.trim().replace(/;+\s*$/, ''));
  const accountId = opts.accountId ?? 'local';
  const timeoutMs = opts.timeoutMs ?? STATEMENT_TIMEOUT_MS;
  const visCsv = opts.visibilities ? opts.visibilities.join(',') : '';
  const start = performance.now();

  const rows = await opts.sql.transaction(async tx => {
    await tx.exec('set transaction read only');
    await tx.query("select set_config('app.account_id', $1, true)", [
      accountId,
    ]);

    await tx.query("select set_config('app.visibilities', $1, true)", [visCsv]);
    await tx.query(
      `set local statement_timeout = '${Math.floor(timeoutMs)}ms'`,
    );

    const wrapped = `select * from (${cleaned}) as _q limit ${MAX_ROWS + 1}`;

    return tx.query<Record<string, unknown>>(wrapped);
  });

  const elapsedMs = performance.now() - start;
  const truncated = rows.length > MAX_ROWS;

  return {
    rows: truncated ? rows.slice(0, MAX_ROWS) : rows,
    truncated,
    elapsedMs,
  };
}

function formatRows(
  rows: Record<string, unknown>[],
  truncated: boolean,
): string {
  if (rows.length === 0) return '(0 rows)';
  const lines: string[] = [];
  let totalChars = 0;
  let clippedRows = false;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const compact: Record<string, unknown> = {};

    for (const [k, v] of Object.entries(row)) {
      if (typeof v === 'string' && v.length > 600) {
        compact[k] = `${v.slice(0, 600)}…`;
      } else {
        compact[k] = v;
      }
    }

    const line = JSON.stringify(compact);

    if (totalChars + line.length + 1 > MAX_OUTPUT_CHARS) {
      clippedRows = true;
      break;
    }

    lines.push(line);
    totalChars += line.length + 1;
  }

  const suffix =
    truncated || clippedRows
      ? `\n... (truncated at ${lines.length} rows; add stricter WHERE / LIMIT / projections)`
      : `\n(${rows.length} row${rows.length === 1 ? '' : 's'})`;

  return lines.join('\n') + suffix;
}

export const MEMORY_SQL_SCHEMA_DOC = `Read-only PostgreSQL query tool over org memories and events (RLS + ACL enforced, 3s timeout, max 100 rows, 12k chars).

Available views (SELECT / WITH only):
1. memories(id text, scope_key text, topic text, text text, visibility text, author_id text, source_url text, occurred_at bigint, occurred_iso text, superseded_by text, updated_at bigint, search_tsv tsvector)
   Curated durable facts and preferences.
2. events(id text, source_type text, container_id text, turn_num int, seq int, role text, title text, body text, author_id text, project_id text, team text, visibility text, source_url text, occurred_at bigint, occurred_iso text, search_tsv tsvector)
   Unified org event log: Loop thread messages (source_type = 'thread', container_id = thread_id, turn_num = 1-based user turn), per-session chronological summaries (source_type = 'session_summary', container_id = thread_id), plus external events ('linear', 'notion', 'slack', 'github').

Tips:
- For timelines, event ordering, or broad multi-session summaries, scan \`events WHERE source_type = 'session_summary' ORDER BY occurred_at\` first (1 compact row per session), then drill into \`source_type = 'thread'\` only for exact quotes/dates.
- Search both views in a single query with UNION ALL when you aren't sure whether a fact is in \`memories\` or \`events\`.
- Use \`search_tsv @@ websearch_to_tsquery('english', '...')\` for fast GIN full-text search, or \`title ILIKE '%...%'\` for thread/doc title scans.
- Always check \`ORDER BY occurred_at DESC\` (and \`turn_num DESC\` inside a thread) to find the latest/final decision in a reversal chain or long thread.
- To read surrounding context in a long thread, query \`events WHERE source_type = 'thread' AND container_id = '...' AND turn_num BETWEEN 180 AND 195 ORDER BY seq\`.
- Project compact columns (e.g. \`left(body, 250)\`) and use \`LIMIT 20\` to scan cheaply.`;

export const MEMORY_SQL_GUIDANCE =
  "When recalling decisions, timelines, reversals, or cross-thread/org history, prefer `query_memory` over `memories` and `events` (supports FTS, title scans, `source_type = 'session_summary'` chronological scans, date/turn ordering, and joins in one call). Use `memory` to remember, update, or forget durable facts, or for simple topic lookups.";

/** Creates the read-only `query_memory` SQL tool for an agent session. */
export function memorySqlTool(opts: MemorySqlOptions): Tool {
  return toolFromDef({
    description: MEMORY_SQL_SCHEMA_DOC,
    concurrent: true,
    schema: z.object({
      sql: z
        .string()
        .min(1)
        .describe(
          'A single read-only PostgreSQL SELECT or WITH query over the `memories` and/or `events` views.',
        ),
    }),
    async run({sql}) {
      const start = performance.now();

      try {
        const res = await runMemorySql(opts, sql);
        opts.onQuery?.({
          elapsedMs: res.elapsedMs,
          rows: res.rows.length,
          truncated: res.truncated,
          ok: true,
        });

        const text = formatRows(res.rows, res.truncated);

        return ok(
          text,
          `${res.rows.length} rows (${Math.round(res.elapsedMs)}ms)`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        opts.onQuery?.({
          elapsedMs: performance.now() - start,
          rows: 0,
          truncated: false,
          ok: false,
          error: msg,
        });

        return fail(`SQL error: ${msg}`);
      }
    },
  });
}
