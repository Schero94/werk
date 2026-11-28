import {createHash} from 'node:crypto';

import type {CoreEvent} from '@n8n-loop/protocol';

import {packHistory, unpackHistory} from '../../stores/thread-packing';
import {compactEvents, type ThreadLog} from '../../stores/workspace/thread-log';
import type {History, ThreadData} from '../../stores/workspace/types';
import type {JournalEntry} from '../../threads/thread-recovery';
import type {Batch, DataBackend} from '../backend';
import {RevConflict} from '../record';
import type {DocumentStore, EntryLog, Storage} from '../storage';
import type {Sql, SqlValue} from './sql';

/** Rows per insert statement; well under Postgres' 65,535 parameters. */
const CHUNK = 500;

/** Inserts `rows` (each `columns.length` values) in as few statements as it can. */
async function insertRows(
  sql: Sql,
  table: string,
  columns: readonly string[],
  rows: readonly SqlValue[][],
  suffix = '',
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const params: SqlValue[] = [];

    const values = chunk.map(row => {
      const marks = row.map(v => {
        params.push(v);

        return `$${params.length}`;
      });

      return `(${marks.join(', ')})`;
    });

    await sql.query(
      `insert into ${table} (${columns.join(', ')}) values ${values.join(', ')} ${suffix}`,
      params,
    );
  }
}

const nextVersion = async (sql: Sql): Promise<number> => {
  const rows = await sql.query<{v: string}>(
    "select nextval('versions')::text as v",
  );

  return Number(rows[0]!.v);
};

/** Records as rows of one table, by kind and id, each kind in its own order. Writes are saved before they resolve. */
export class PgRecords implements DataBackend {
  constructor(private readonly sql: Sql) {}

  async load(kind: string): Promise<unknown[]> {
    const rows = await this.sql.query<{data: unknown}>(
      'select data from records where kind = $1 order by pos, id',
      [kind],
    );

    return rows.map(r => r.data);
  }

  async collectionVersion(kind: string): Promise<number> {
    const rows = await this.sql.query<{version: string}>(
      'select version::text as version from collection_versions where kind = $1',
      [kind],
    );

    return rows[0] ? Number(rows[0].version) : 0;
  }

  async nextEpoch(): Promise<string> {
    const rows = await this.sql.query<{v: string}>(
      "select nextval('change_epochs')::text as v",
    );

    return rows[0]!.v;
  }

  async write(batch: Batch): Promise<void> {
    await this.sql.transaction(async tx => {
      for (const [kind, write] of Object.entries(batch)) {
        if (write.expectedRev) {
          const ids = Object.keys(write.expectedRev);

          if (ids.length > 0) {
            const current = await tx.query<{id: string; rev: string | null}>(
              'select id, rev::text as rev from records where kind = $1 and id in (select json_array_elements_text($2::json))',
              [kind, ids],
            );

            const byId = new Map(
              current.map(r => [r.id, r.rev === null ? 0 : Number(r.rev)]),
            );

            for (const [id, expected] of Object.entries(write.expectedRev)) {
              const actual = byId.has(id) ? byId.get(id)! : null;
              if (actual !== expected)
                throw new RevConflict(kind, id, expected, actual);
            }
          }
        }

        if (write.delete.length > 0)
          await tx.query(
            'delete from records where kind = $1 and id in (select json_array_elements_text($2::json))',
            [kind, write.delete],
          );

        if (write.put.length > 0) {
          const topRows = await tx.query<{top: string | null}>(
            'select max(pos)::text as top from records where kind = $1',
            [kind],
          );

          const top = topRows[0]?.top;
          let pos = top === null || top === undefined ? 0 : Number(top) + 1;

          await insertRows(
            tx,
            'records',
            ['kind', 'id', 'account_id', 'rev', 'pos', 'data'],
            write.put.map(row => {
              const r = row as {id: string; accountId?: string; rev?: number};

              return [
                kind,
                r.id,
                r.accountId ?? null,
                r.rev ?? null,
                pos++,
                JSON.stringify(row),
              ];
            }),
            `on conflict (kind, id) do update set data = excluded.data, rev = excluded.rev,
             account_id = excluded.account_id, updated_at = now()`,
          );
        }

        // An order names every row the collection keeps, in order; rows it leaves out are gone.
        if (write.order) {
          await tx.query(
            `delete from records where kind = $1
             and id not in (select json_array_elements_text($2::json))`,
            [kind, write.order],
          );

          await tx.query(
            `update records set pos = o.ord from json_array_elements_text($2::json) with ordinality as o(id, ord)
             where records.kind = $1 and records.id = o.id`,
            [kind, write.order],
          );
        }

        await tx.query(
          `insert into collection_versions (kind, version) values ($1, nextval('versions'))
           on conflict (kind) do update set version = excluded.version`,
          [kind],
        );
      }
    });
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * Documents as rows, kept in memory once read: this process is the database's only writer (the data folder's lock
 * makes sure), so what it last read or wrote is what's there.
 */
export class PgDocuments implements DocumentStore {
  private readonly cache = new Map<
    string,
    {text: string; version: number} | null
  >();

  constructor(
    private readonly sql: Sql,
    /**
     * Also written to these files, for whoever reads them before any host starts: main reads feature flags from
     * settings.json at launch.
     */
    private readonly mirror?: {names: readonly string[]; to: DocumentStore},
  ) {}

  async read(name: string): Promise<string | undefined> {
    return (await this.get(name))?.text;
  }

  async write(name: string, text: string): Promise<void> {
    const version = await this.sql.transaction(async tx => {
      const v = await nextVersion(tx);
      await tx.query(
        `insert into documents (name, body, version) values ($1, $2, $3)
         on conflict (name) do update set body = excluded.body, version = excluded.version, updated_at = now()`,
        [name, text, v],
      );

      return v;
    });

    this.cache.set(name, {text, version});
    if (this.mirror?.names.includes(name))
      await this.mirror.to.write(name, text);
  }

  async version(name: string): Promise<number> {
    return (await this.get(name))?.version ?? 0;
  }

  async setAside(name: string, reason: string): Promise<void> {
    const aside = `${name}.corrupt-${Date.now()}`;
    console.error(
      `${name} couldn't be read (${reason}); set it aside as ${aside}.`,
    );

    await this.sql.query('update documents set name = $2 where name = $1', [
      name,
      aside,
    ]);

    this.cache.delete(name);
  }

  /** Drops what it remembers, after the table was changed behind its back. */
  forget(): void {
    this.cache.clear();
  }

  /** Every document's name, for copying out. */
  async names(): Promise<string[]> {
    const rows = await this.sql.query<{name: string}>(
      'select name from documents order by name',
    );

    return rows.map(r => r.name).filter(n => !n.includes('.corrupt-'));
  }

  private async get(
    name: string,
  ): Promise<{text: string; version: number} | null> {
    const cached = this.cache.get(name);
    if (cached !== undefined) return cached;

    const rows = await this.sql.query<{body: string; version: string}>(
      'select body, version::text as version from documents where name = $1',
      [name],
    );

    const row = rows[0];
    const doc = row ? {text: row.body, version: Number(row.version)} : null;
    this.cache.set(name, doc);

    return doc;
  }
}

/** Logs as rows by stream, in the order they were added. */
export class PgEntryLog implements EntryLog {
  constructor(private readonly sql: Sql) {}

  async append(stream: string, entries: readonly unknown[]): Promise<void> {
    if (entries.length === 0) return;
    await this.sql.transaction(async tx =>
      insertRows(
        tx,
        'log_entries',
        ['stream', 'entry'],
        entries.map(e => [stream, JSON.stringify(e)]),
      ),
    );
  }

  async replace(stream: string, entries: readonly unknown[]): Promise<void> {
    await this.sql.transaction(async tx => {
      await tx.query('delete from log_entries where stream = $1', [stream]);

      if (entries.length > 0) {
        await insertRows(
          tx,
          'log_entries',
          ['stream', 'entry'],
          entries.map(e => [stream, JSON.stringify(e)]),
        );
      }
    });
  }

  async read<T>(stream: string): Promise<T[]> {
    const rows = await this.sql.query<{body: string}>(
      `select '[' || coalesce(string_agg(entry::text, ',' order by seq), '') || ']' as body
       from log_entries where stream = $1`,
      [stream],
    );

    return JSON.parse(rows[0]!.body) as T[];
  }

  async streams(prefix: string): Promise<string[]> {
    const rows = await this.sql.query<{stream: string}>(
      'select distinct stream from log_entries where left(stream, length($1)) = $1 order by stream',
      [prefix],
    );

    return rows.map(r => r.stream);
  }
}

interface Row {
  json: string;
  hash: string;
}

/** Rows as the JSON array a read puts together: the `json` column keeps text as given, so it's the same text. */
const joinRows = (rows: readonly Row[]): string =>
  `[${rows.map(r => r.json).join(',')}]`;

const rowsOf = (items: readonly unknown[]): Row[] =>
  items.map(item => {
    const json = JSON.stringify(item);

    return {json, hash: createHash('sha1').update(json).digest('base64')};
  });

/** A thread's saved state as `thread_logs` has it; all 0 for a thread with nothing saved. */
interface ThreadMeta {
  version: number;
  journal: number;
  size: number;
}

/** A thread's conversation as JSON text, as of `version`: what a read parses, without asking the database again. */
interface CachedText {
  version: number;
  messages?: string;
  events?: string;
}

const textCharsOf = (text: CachedText): number =>
  (text.messages?.length ?? 0) + (text.events?.length ?? 0);

/** How much conversation text the read cache holds by default, in characters (about bytes: it's mostly ASCII). */
export const THREAD_TEXT_BUDGET = 48 * 1024 * 1024;

const NO_META: ThreadMeta = {version: 0, journal: 0, size: 0};

/**
 * Threads' conversations as rows: each history message and event by position, and a running turn's journal by the
 * order its steps came. Saving a thread compares it with what's kept and rewrites from the first row that differs, so
 * the end of a long turn writes the turn, not the thread.
 *
 * Reads are cached here, as nothing else writes these tables: the data folder's lock lets one process open the
 * database, and every write goes through this object. Versions and sizes are all held (a row per thread), so the
 * checks the open-thread list makes on every access never reach the database. Recently read or written
 * conversations are held as JSON text up to `budget` characters, least recently used dropped first; a hit only
 * parses, like reading a file. Text rather than parsed objects, so every read hands out its own copy to change.
 */
export class PgThreadLog implements ThreadLog {
  /** The hashes of each thread's kept rows, as last read or written. */
  private readonly kept = new Map<
    string,
    {messages: string[]; events: string[]}
  >();

  /** Every thread's saved state, loaded whole on first use. */
  private metas: Map<string, ThreadMeta> | undefined;
  private metasLoading: Promise<Map<string, ThreadMeta>> | undefined;

  /** Map order is recency order. */
  private readonly texts = new Map<string, CachedText>();
  private textChars = 0;
  /** Threads whose `thread_journal` is known to be empty, so repeated reads don't scan the journal table. */
  private readonly emptyJournals = new Set<string>();

  constructor(
    private readonly sql: Sql,
    private readonly budget = THREAD_TEXT_BUDGET,
  ) {}

  async read(id: string): Promise<ThreadData> {
    const [history, events] = await Promise.all([
      this.readHistory(id),
      this.readEvents(id),
    ]);

    return {history, events};
  }

  async readEvents(id: string): Promise<CoreEvent[]> {
    const version = (await this.meta(id)).version;
    if (version === 0) return [];
    const cached = await this.cachedText(id);
    if (cached?.events !== undefined)
      return JSON.parse(cached.events) as CoreEvent[];

    const events = await this.bodyRows('thread_events', id);
    const latest = this.texts.get(id);
    this.keepText(id, {
      version,
      ...(latest?.version === version &&
        latest.messages !== undefined && {messages: latest.messages}),
      events,
    });

    return JSON.parse(events) as CoreEvent[];
  }

  async readHistory(id: string): Promise<History> {
    const version = (await this.meta(id)).version;
    if (version === 0) return [];
    const cached = await this.cachedText(id);
    if (cached?.messages !== undefined)
      return unpackHistory(
        JSON.parse(cached.messages) as ThreadData['history'],
      );

    const messages = await this.bodyRows('thread_messages', id);
    const latest = this.texts.get(id);
    this.keepText(id, {
      version,
      messages,
      ...(latest?.version === version &&
        latest.events !== undefined && {events: latest.events}),
    });

    return unpackHistory(JSON.parse(messages) as ThreadData['history']);
  }

  /** How the read cache stands, for benchmarks and tests. */
  cacheStats(): {threads: number; chars: number} {
    return {threads: this.texts.size, chars: this.textChars};
  }

  private async cachedText(id: string): Promise<CachedText | undefined> {
    const text = this.texts.get(id);
    if (!text) return undefined;

    if (text.version !== (await this.meta(id)).version) {
      this.dropText(id);

      return undefined;
    }

    this.texts.delete(id);
    this.texts.set(id, text);

    return text;
  }

  private keepText(id: string, text: CachedText): void {
    this.dropText(id);
    const chars = textCharsOf(text);
    // Nothing saved yet, or bigger than the whole budget: not worth holding.
    if (text.version === 0 || chars > this.budget) return;

    this.texts.set(id, text);
    this.textChars += chars;

    for (const [oldest, t] of this.texts) {
      if (this.textChars <= this.budget) break;
      this.texts.delete(oldest);
      this.textChars -= textCharsOf(t);
    }
  }

  private dropText(id: string): void {
    const text = this.texts.get(id);
    if (!text) return;
    this.texts.delete(id);
    this.textChars -= textCharsOf(text);
  }

  /**
   * A thread's rows in order, as one JSON array put together by Postgres: parsing one string is about twice as fast as
   * a row each, which matters for threads of thousands of events. Hashes aren't fetched on read; writes look them up
   * once if needed.
   */
  private async bodyRows(
    table: 'thread_messages' | 'thread_events',
    id: string,
  ): Promise<string> {
    const result = await this.sql.query<{body: string}>(
      `select '[' || coalesce(string_agg(body::text, ',' order by idx), '') || ']' as body
       from ${table} where thread_id = $1`,
      [id],
    );

    const row = result[0]!;

    return row.body;
  }

  async write(id: string, data: ThreadData): Promise<void> {
    const messages = rowsOf(packHistory(data.history));
    const compacted = compactEvents(data.events);
    const events = rowsOf(compacted);
    const size = [...messages, ...events].reduce(
      (n, r) => n + r.json.length,
      0,
    );

    let version = 0;
    this.dropText(id);

    try {
      await this.sql.transaction(async tx => {
        version = await this.writeRows(
          tx,
          id,
          messages,
          events,
          compacted,
          size,
        );
      });
    } catch (err) {
      // Rolled back; to be safe, the next write reads what's kept from the database instead of trusting the hashes.
      this.kept.delete(id);
      throw err;
    }

    this.kept.set(id, {
      messages: messages.map(m => m.hash),
      events: events.map(e => e.hash),
    });

    await this.setMeta(id, {...(await this.meta(id)), version, size});
    this.keepText(id, {
      version,
      messages: joinRows(messages),
      events: joinRows(events),
    });
  }

  /** Replaces what changed of a thread's rows; gives its new version. */
  private async writeRows(
    tx: Sql,
    id: string,
    messages: readonly Row[],
    events: readonly Row[],
    compacted: readonly CoreEvent[],
    size: number,
  ): Promise<number> {
    const kept = this.kept.get(id) ?? (await this.keptHashes(tx, id));
    await this.rewrite(
      tx,
      'thread_messages',
      id,
      kept.messages,
      messages,
      () => [],
    );
    await this.rewrite(tx, 'thread_events', id, kept.events, events, i => [
      (compacted[i] as {seq?: number} | undefined)?.seq ?? null,
    ]);

    const res = await tx.query<{version: string}>(
      `insert into thread_logs (thread_id, version, size) values ($1, nextval('versions'), $2)
       on conflict (thread_id) do update set version = excluded.version, size = excluded.size
       returning version::text as version`,
      [id, size],
    );

    return Number(res[0]!.version);
  }

  async journal(id: string): Promise<JournalEntry[]> {
    if ((await this.meta(id)).journal === 0 || this.emptyJournals.has(id))
      return [];
    const rows = (
      await this.sql.query<{body: JournalEntry}>(
        'select body from thread_journal where thread_id = $1 order by idx',
        [id],
      )
    ).map(r => r.body);

    if (rows.length === 0) this.emptyJournals.add(id);

    return rows;
  }

  async appendJournal(id: string, entry: JournalEntry): Promise<void> {
    let journal = 0;

    await this.sql.transaction(async tx => {
      await tx.query(
        'insert into thread_journal (thread_id, body) values ($1, $2)',
        [id, JSON.stringify(entry)],
      );

      journal = await this.bumpJournal(tx, id);
    });

    this.emptyJournals.delete(id);
    await this.setMeta(id, {...(await this.meta(id)), journal});
  }

  async clearJournal(id: string): Promise<void> {
    let journal = 0;

    await this.sql.transaction(async tx => {
      await tx.query('delete from thread_journal where thread_id = $1', [id]);
      journal = await this.bumpJournal(tx, id);
    });

    this.emptyJournals.add(id);
    await this.setMeta(id, {...(await this.meta(id)), journal});
  }

  /**
   * Acquires or renews an expiring write lease on `id` for `owner`. Succeeds atomically when no lease exists, `owner`
   * already holds it, or the previous holder's lease has expired (`expires_at <= now`).
   */
  async acquireLease(
    id: string,
    owner: string,
    ttlMs: number,
    now = Date.now(),
  ): Promise<boolean> {
    const expiresAt = now + ttlMs;
    const rows = await this.sql.query<{owner: string}>(
      `insert into thread_leases (thread_id, owner, expires_at) values ($1, $2, $3)
       on conflict (thread_id) do update
         set owner = excluded.owner, expires_at = excluded.expires_at
         where thread_leases.owner = $2 or thread_leases.expires_at <= $4
       returning owner`,
      [id, owner, expiresAt, now],
    );

    return rows.length > 0 && rows[0]!.owner === owner;
  }

  async releaseLease(id: string, owner: string): Promise<void> {
    await this.sql.query(
      'delete from thread_leases where thread_id = $1 and owner = $2',
      [id, owner],
    );
  }

  async leaseOwner(id: string, now = Date.now()): Promise<string | null> {
    const rows = await this.sql.query<{owner: string}>(
      'select owner from thread_leases where thread_id = $1 and expires_at > $2',
      [id, now],
    );

    return rows[0]?.owner ?? null;
  }

  /** Whether another host currently holds an unexpired write lease for this thread. */
  async writtenElsewhere(id: string): Promise<boolean> {
    return (await this.leaseOwner(id)) !== null;
  }

  async version(id: string): Promise<number> {
    return (await this.meta(id)).version;
  }

  async eventsVersion(id: string): Promise<string> {
    const m = await this.meta(id);

    return `${m.version}:${m.journal}`;
  }

  async size(id: string): Promise<number> {
    return (await this.meta(id)).size;
  }

  async remove(id: string): Promise<void> {
    await this.sql.transaction(async tx => {
      for (const table of [
        'thread_messages',
        'thread_events',
        'thread_journal',
        'thread_logs',
      ])
        await tx.query(`delete from ${table} where thread_id = $1`, [id]);
    });

    this.kept.delete(id);
    this.dropText(id);
    this.emptyJournals.delete(id);
    this.metas?.delete(id);
  }

  /** Drops what it remembers, after the tables were changed behind its back. */
  forget(): void {
    this.kept.clear();
    this.texts.clear();
    this.textChars = 0;
    this.emptyJournals.clear();
    this.metas = undefined;
    this.metasLoading = undefined;
  }

  /** Every thread with a saved conversation or journal, for copying out. */
  async ids(): Promise<string[]> {
    const rows = await this.sql.query<{thread_id: string}>(
      'select thread_id from thread_logs order by thread_id',
    );

    return rows.map(r => r.thread_id);
  }

  private async meta(id: string): Promise<ThreadMeta> {
    return (await this.allMetas()).get(id) ?? NO_META;
  }

  private async setMeta(id: string, meta: ThreadMeta): Promise<void> {
    (await this.allMetas()).set(id, meta);
  }

  private async allMetas(): Promise<Map<string, ThreadMeta>> {
    if (this.metas) return this.metas;
    this.metasLoading ??= (async () => {
      const rows = await this.sql.query<{
        thread_id: string;
        version: string;
        journal_version: string;
        size: string;
      }>(
        `select thread_id, version::text as version, journal_version::text as journal_version, size::text as size
         from thread_logs`,
      );

      const map = new Map(
        rows.map(r => [
          r.thread_id,
          {
            version: Number(r.version),
            journal: Number(r.journal_version),
            size: Number(r.size),
          },
        ]),
      );

      this.metas = map;

      return map;
    })().catch(err => {
      this.metasLoading = undefined;
      throw err;
    });

    return this.metasLoading;
  }

  /** Gives the journal's new version. */
  private async bumpJournal(tx: Sql, id: string): Promise<number> {
    // A thread with only a journal (its first turn still running) has no version yet: 0 until its first save.
    const rows = await tx.query<{v: string}>(
      `insert into thread_logs (thread_id, version, journal_version) values ($1, 0, nextval('versions'))
       on conflict (thread_id) do update set journal_version = excluded.journal_version
       returning journal_version::text as v`,
      [id],
    );

    return Number(rows[0]!.v);
  }

  private async keptHashes(
    tx: Sql,
    id: string,
  ): Promise<{messages: string[]; events: string[]}> {
    const hashes = async (table: string) => {
      const rows = await tx.query<{hash: string}>(
        `select hash from ${table} where thread_id = $1 order by idx`,
        [id],
      );

      return rows.map(r => r.hash);
    };

    return {
      messages: await hashes('thread_messages'),
      events: await hashes('thread_events'),
    };
  }

  /** Replaces a thread's rows from the first that differs from what's kept. */
  private async rewrite(
    tx: Sql,
    table: 'thread_messages' | 'thread_events',
    id: string,
    kept: readonly string[],
    rows: readonly Row[],
    extra: (i: number) => SqlValue[],
  ): Promise<void> {
    let from = 0;
    while (
      from < rows.length &&
      from < kept.length &&
      rows[from]!.hash === kept[from]
    )
      from++;
    if (from === rows.length && from === kept.length) return;

    if (from < kept.length)
      await tx.query(
        `delete from ${table} where thread_id = $1 and idx >= $2`,
        [id, from],
      );

    const columns =
      table === 'thread_events'
        ? ['thread_id', 'idx', 'hash', 'body', 'seq']
        : ['thread_id', 'idx', 'hash', 'body'];

    await insertRows(
      tx,
      table,
      columns,
      rows
        .slice(from)
        .map((r, i) => [id, from + i, r.hash, r.json, ...extra(from + i)]),
    );
  }
}

/** Postgres storage on `sql`: every part in one database. */
export interface PgStorage extends Storage {
  workspace: DataBackend;
  documents: PgDocuments;
  logs: PgEntryLog;
  threadLog: PgThreadLog;
  sql: Sql;
}

/** Storage in a database; records go through `workspace` as given, e.g. split into account rows and host bindings. */
export function pgStorage(
  sql: Sql,
  options: {
    workspace?: (records: PgRecords) => DataBackend;
    mirror?: {names: readonly string[]; to: DocumentStore};
  } = {},
): PgStorage {
  const records = new PgRecords(sql);

  return {
    sql,
    workspace: options.workspace?.(records) ?? records,
    documents: new PgDocuments(sql, options.mirror),
    logs: new PgEntryLog(sql),
    threadLog: new PgThreadLog(sql),
    close: () => sql.close(),
  };
}
