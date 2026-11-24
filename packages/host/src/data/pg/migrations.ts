import type {SyncSql} from './sql';

/**
 * The schema, as numbered plain-SQL steps run once each, in order, each in its own transaction. They're written for
 * both PGlite and Cloud SQL, so they use nothing either lacks. Add, never edit: a new column comes in a new step before
 * anything stops writing the old one, and a column is only dropped a release after nothing reads it, so an older server
 * still runs against a newer schema and a deploy can be rolled back.
 *
 * JSON is kept as `json`, not `jsonb`, so what's read back is exactly what was written, key order included.
 */
export const MIGRATIONS: readonly {id: number; name: string; sql: string}[] = [
  {
    id: 1,
    name: 'storage',
    sql: `
      create sequence versions;

      -- Records (projects, threads, what's open, host bindings): one row per record, in its collection's order.
      create table records (
        kind text not null,
        id text not null,
        account_id text,
        rev bigint,
        pos bigint not null,
        data json not null,
        updated_at timestamptz not null default now(),
        primary key (kind, id)
      );
      create index records_order on records (kind, pos);

      -- Whole documents by name, such as settings.json.
      create table documents (
        name text primary key,
        body text not null,
        version bigint not null,
        updated_at timestamptz not null default now()
      );

      -- Append-only logs by stream, such as usage/2026-11.jsonl.
      create table log_entries (
        stream text not null,
        seq bigserial,
        entry json not null,
        primary key (stream, seq)
      );

      -- Threads' conversations. A thread's history messages and events are rows by position, so the end of a turn
      -- rewrites only what changed: usually the last few rows.
      create table thread_logs (
        thread_id text primary key,
        version bigint not null,
        journal_version bigint not null default 0,
        size bigint not null default 0
      );
      create table thread_messages (
        thread_id text not null,
        idx integer not null,
        hash text not null,
        body json not null,
        primary key (thread_id, idx)
      );
      create table thread_events (
        thread_id text not null,
        idx integer not null,
        seq bigint,
        hash text not null,
        body json not null,
        primary key (thread_id, idx)
      );
      create table thread_journal (
        thread_id text not null,
        idx bigserial,
        body json not null,
        primary key (thread_id, idx)
      );

      -- Facts about this database itself, e.g. whether it holds the newest copy of the data.
      create table meta (
        key text primary key,
        value json not null
      );
    `,
  },
];

/** Brings the schema up to date; gives the ids it ran. */
export function migrate(sql: SyncSql): number[] {
  sql.exec(
    'create table if not exists schema_migrations (id integer primary key, name text not null, applied_at timestamptz not null default now())',
  );

  const done = new Set(
    sql.query<{id: number}>('select id from schema_migrations').map(r => r.id),
  );

  const ran: number[] = [];

  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;

    sql.transaction(() => {
      sql.exec(m.sql);
      sql.query('insert into schema_migrations (id, name) values ($1, $2)', [
        m.id,
        m.name,
      ]);
    });

    ran.push(m.id);
  }

  return ran;
}
