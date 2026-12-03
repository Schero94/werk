import {randomUUID} from 'node:crypto';

import {buildOrTsQuery} from './search-text';
import type {Sql, SqlValue} from './sql';

export type OrgEventSource =
  | 'linear'
  | 'notion'
  | 'slack'
  | 'github'
  | 'thread'
  | 'session_summary';

export interface OrgEventInput {
  id?: string;
  sourceType: OrgEventSource;
  externalId: string;
  team?: string;
  /** ACL tag: `'org'`, `'team:<id>'`, or `'private:<user>'` (default `'org'`). */
  visibility?: string;
  authorId?: string;
  title: string;
  body: string;
  sourceUrl?: string;
  occurredAt: number;
  metadata?: Record<string, unknown>;
}

export interface OrgEventRecord extends OrgEventInput {
  id: string;
  visibility: string;
  ingestedAt: number;
  metadata: Record<string, unknown>;
}

export interface OrgEventQuery {
  query?: string;
  sourceTypes?: readonly OrgEventSource[];
  team?: string;
  authorId?: string;
  since?: number;
  until?: number;
  /** Caller ACL tags; when provided, only events with `visibility = any(visibilities)` are returned. */
  visibilities?: readonly string[];
  limit?: number;
}

export interface OrgEventHit {
  id: string;
  sourceType: OrgEventSource;
  externalId: string;
  team?: string;
  visibility: string;
  authorId?: string;
  title: string;
  sourceUrl?: string;
  occurredAt: number;
  snippet: string;
  rank: number;
}

function pgTextArray(values: readonly string[]): string {
  return `{${values.map(v => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;
}

/**
 * Append-only L2 org event log backed by Postgres (`org_events`), with weighted title+body FTS, ACL filtering,
 * and structured filtering by source, team, author, and time window.
 */
export class PgOrgEventStore {
  constructor(
    private readonly sql: Sql,
    private readonly accountId = 'local',
  ) {}

  /** Idempotently ingests or updates an org event keyed by `(account_id, source_type, external_id)`. */
  async upsert(input: OrgEventInput): Promise<OrgEventRecord> {
    const id = input.id ?? `oe_${randomUUID()}`;
    const visibility = input.visibility ?? 'org';
    const ingestedAt = Date.now();
    const metadata = input.metadata ?? {};

    const rows = await this.sql.query<{id: string}>(
      `insert into org_events (
         account_id, id, source_type, external_id, team, visibility, author_id,
         title, body, source_url, occurred_at, ingested_at, metadata
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::json)
       on conflict (account_id, source_type, external_id) do update set
         team = excluded.team,
         visibility = excluded.visibility,
         author_id = excluded.author_id,
         title = excluded.title,
         body = excluded.body,
         source_url = excluded.source_url,
         occurred_at = excluded.occurred_at,
         ingested_at = excluded.ingested_at,
         metadata = excluded.metadata
       returning id`,
      [
        this.accountId,
        id,
        input.sourceType,
        input.externalId,
        input.team ?? null,
        visibility,
        input.authorId ?? null,
        input.title,
        input.body,
        input.sourceUrl ?? null,
        input.occurredAt,
        ingestedAt,
        JSON.stringify(metadata),
      ] as SqlValue[],
    );

    return {
      ...input,
      id: rows[0]?.id ?? id,
      visibility,
      ingestedAt,
      metadata,
    };
  }

  /** Bulk ingests org events in a single transaction. */
  async upsertBatch(inputs: readonly OrgEventInput[]): Promise<number> {
    if (inputs.length === 0) return 0;
    await this.sql.transaction(async tx => {
      const store = new PgOrgEventStore(tx, this.accountId);

      for (const item of inputs) {
        await store.upsert(item);
      }
    });

    return inputs.length;
  }

  /**
   * Structured + full-text query over `org_events` (RLS-scoped). Supports both free-text FTS (with weighted title A /
   * body B and recency tie-break) and structured filtering (sourceTypes, team, authorId, since/until, visibilities).
   */
  async search(options: OrgEventQuery = {}): Promise<OrgEventHit[]> {
    const limit = Math.max(1, Math.min(options.limit ?? 15, 50));
    const query = options.query?.trim() ?? '';

    if (
      options.visibilities !== undefined &&
      options.visibilities.length === 0
    ) {
      return [];
    }

    const buildFilters = (params: SqlValue[]): string => {
      const clauses: string[] = [];

      if (options.sourceTypes && options.sourceTypes.length > 0) {
        clauses.push(
          `and e.source_type = any($${params.push(pgTextArray(options.sourceTypes))}::text[])`,
        );
      }

      if (options.team) {
        clauses.push(
          `and lower(e.team) = lower($${params.push(options.team)})`,
        );
      }

      if (options.authorId) {
        clauses.push(`and e.author_id = $${params.push(options.authorId)}`);
      }

      if (options.since !== undefined) {
        clauses.push(`and e.occurred_at >= $${params.push(options.since)}`);
      }

      if (options.until !== undefined) {
        clauses.push(`and e.occurred_at <= $${params.push(options.until)}`);
      }

      if (options.visibilities !== undefined) {
        clauses.push(
          `and e.visibility = any($${params.push(pgTextArray(options.visibilities))}::text[])`,
        );
      }

      return clauses.join('\n');
    };

    if (!query) {
      const params: SqlValue[] = [this.accountId];
      const filters = buildFilters(params);
      const limitParam = params.push(limit);
      const rows = await this.sql.query<{
        id: string;
        source_type: OrgEventSource;
        external_id: string;
        team: string | null;
        visibility: string;
        author_id: string | null;
        title: string;
        body: string;
        source_url: string | null;
        occurred_at: string;
      }>(
        `select e.id, e.source_type, e.external_id, e.team, e.visibility, e.author_id,
                e.title, left(e.body, 220) as body, e.source_url, e.occurred_at::text as occurred_at
         from org_events e
         where e.account_id = $1
           ${filters}
         order by e.occurred_at desc
         limit $${limitParam}`,
        params,
      );

      return rows.map(r => ({
        id: r.id,
        sourceType: r.source_type,
        externalId: r.external_id,
        ...(r.team ? {team: r.team} : {}),
        visibility: r.visibility,
        ...(r.author_id ? {authorId: r.author_id} : {}),
        title: r.title,
        ...(r.source_url ? {sourceUrl: r.source_url} : {}),
        occurredAt: Number(r.occurred_at),
        snippet: r.body,
        rank: 0,
      }));
    }

    const run = async (
      tsExpr: string,
      tsArg: string,
      minTerms?: readonly string[],
    ): Promise<OrgEventHit[]> => {
      const params: SqlValue[] = [this.accountId, tsArg];
      const filters = buildFilters(params);
      const minTermsClause =
        minTerms && minTerms.length >= 2
          ? `and (select count(*) from unnest($${params.push(pgTextArray(minTerms))}::text[]) as term where e.search_tsv @@ plainto_tsquery('english', term)) >= 2`
          : '';

      const limitParam = params.push(limit);

      const rows = await this.sql.query<{
        id: string;
        source_type: OrgEventSource;
        external_id: string;
        team: string | null;
        visibility: string;
        author_id: string | null;
        title: string;
        source_url: string | null;
        occurred_at: string;
        snippet: string;
        rank: number;
      }>(
        `with q as (select ${tsExpr} as tsq)
         select
           e.id, e.source_type, e.external_id, e.team, e.visibility, e.author_id,
           e.title, e.source_url, e.occurred_at::text as occurred_at,
           ts_headline(
             'english',
             coalesce(e.title || ' — ' || e.body, ''),
             q.tsq,
             'MaxFragments=2, MaxWords=30, MinWords=10, StartSel=<<, StopSel=>>'
           ) as snippet,
           ts_rank_cd(e.search_tsv, q.tsq, 32) as rank
         from org_events e, q
         where e.account_id = $1
           ${filters}
           and e.search_tsv @@ q.tsq
           ${minTermsClause}
         order by rank desc, e.occurred_at desc
         limit $${limitParam}`,
        params,
      );

      return rows.map(r => ({
        id: r.id,
        sourceType: r.source_type,
        externalId: r.external_id,
        ...(r.team ? {team: r.team} : {}),
        visibility: r.visibility,
        ...(r.author_id ? {authorId: r.author_id} : {}),
        title: r.title,
        ...(r.source_url ? {sourceUrl: r.source_url} : {}),
        occurredAt: Number(r.occurred_at),
        snippet: r.snippet ?? '',
        rank: Number(r.rank),
      }));
    };

    const strict = await run("websearch_to_tsquery('english', $2)", query);
    if (strict.length > 0) return strict;

    const orQuery = buildOrTsQuery(query);
    if (!orQuery) return [];
    const terms = orQuery.split(' | ');

    return run("to_tsquery('english', $2)", orQuery, terms);
  }
}
