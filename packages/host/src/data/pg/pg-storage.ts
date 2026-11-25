import {createHash} from 'node:crypto';

import type {CoreEvent} from '@n8n-loop/protocol';

import {packHistory, unpackHistory} from '../../stores/thread-packing';
import {compactEvents, type ThreadLog} from '../../stores/workspace/thread-log';
import type {History, ThreadData} from '../../stores/workspace/types';
import type {JournalEntry} from '../../threads/thread-recovery';
import type {Batch, DataBackend} from '../backend';
import type {DocumentStore, EntryLog, Storage} from '../storage';
import type {SqlValue, SyncSql} from './sql';

/** Rows per insert statement; well under Postgres' 65,535 parameters. */
const CHUNK = 500;

/** Inserts `rows` (each `columns.length` values) in as few statements as it can. */
function insertRows(
  sql: SyncSql,
  table: string,
  columns: readonly string[],
  rows: readonly SqlValue[][],
  suffix = '',
): void {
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

    sql.query(
      `insert into ${table} (${columns.join(', ')}) values ${values.join(', ')} ${suffix}`,
      params,
    );
  }
}

const nextVersion = (sql: SyncSql) =>
  Number(sql.query<{v: string}>("select nextval('versions')::text as v")[0]!.v);

/** Records as rows of one table, by kind and id, each kind in its own order. Writes are saved before they return. */
export class PgRecords implements DataBackend {
  constructor(private readonly sql: SyncSql) {}

  load(kind: string): unknown[] {
    return this.sql
      .query<{data: unknown}>(
        'select data from records where kind = $1 order by pos, id',
        [kind],
      )
      .map(r => r.data);
  }

  write(batch: Batch): void {
    this.sql.transaction(() => {
      for (const [kind, write] of Object.entries(batch)) {
        if (write.delete.length > 0)
          this.sql.query(
            'delete from records where kind = $1 and id in (select json_array_elements_text($2::json))',
            [kind, write.delete],
          );

        if (write.put.length > 0) {
          const top = this.sql.query<{top: string | null}>(
            'select max(pos)::text as top from records where kind = $1',
            [kind],
          )[0]?.top;

          let pos = top === null || top === undefined ? 0 : Number(top) + 1;

          insertRows(
            this.sql,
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
          this.sql.query(
            `delete from records where kind = $1
             and id not in (select json_array_elements_text($2::json))`,
            [kind, write.order],
          );

          this.sql.query(
            `update records set pos = o.ord from json_array_elements_text($2::json) with ordinality as o(id, ord)
             where records.kind = $1 and records.id = o.id`,
            [kind, write.order],
          );
        }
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
    private readonly sql: SyncSql,
    /**
     * Also written to these files, for whoever reads them before any host starts: main reads feature flags from
     * settings.json at launch.
     */
    private readonly mirror?: {names: readonly string[]; to: DocumentStore},
  ) {}

  read(name: string): string | undefined {
    return this.get(name)?.text;
  }

  write(name: string, text: string): void {
    const version = this.sql.transaction(() => {
      const v = nextVersion(this.sql);
      this.sql.query(
        `insert into documents (name, body, version) values ($1, $2, $3)
         on conflict (name) do update set body = excluded.body, version = excluded.version, updated_at = now()`,
        [name, text, v],
      );

      return v;
    });

    this.cache.set(name, {text, version});
    if (this.mirror?.names.includes(name)) this.mirror.to.write(name, text);
  }

  version(name: string): number {
    return this.get(name)?.version ?? 0;
  }

  setAside(name: string, reason: string): void {
    const aside = `${name}.corrupt-${Date.now()}`;
    console.error(
      `${name} couldn't be read (${reason}); set it aside as ${aside}.`,
    );

    this.sql.query('update documents set name = $2 where name = $1', [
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
  names(): string[] {
    return this.sql
      .query<{name: string}>('select name from documents order by name')
      .map(r => r.name)
      .filter(n => !n.includes('.corrupt-'));
  }

  private get(name: string): {text: string; version: number} | null {
    const cached = this.cache.get(name);
    if (cached !== undefined) return cached;

    const row = this.sql.query<{body: string; version: string}>(
      'select body, version::text as version from documents where name = $1',
      [name],
    )[0];

    const doc = row ? {text: row.body, version: Number(row.version)} : null;
    this.cache.set(name, doc);

    return doc;
  }
}

/** Logs as rows by stream, in the order they were added. */
export class PgEntryLog implements EntryLog {
  constructor(private readonly sql: SyncSql) {}

  append(stream: string, entries: readonly unknown[]): void {
    if (entries.length === 0) return;
    this.sql.transaction(() =>
      insertRows(
        this.sql,
        'log_entries',
        ['stream', 'entry'],
        entries.map(e => [stream, JSON.stringify(e)]),
      ),
    );
  }

  replace(stream: string, entries: readonly unknown[]): void {
    this.sql.transaction(() => {
      this.sql.query('delete from log_entries where stream = $1', [stream]);
      this.append(stream, entries);
    });
  }

  read<T>(stream: string): T[] {
    return JSON.parse(
      this.sql.query<{body: string}>(
        `select '[' || coalesce(string_agg(entry::text, ',' order by seq), '') || ']' as body
         from log_entries where stream = $1`,
        [stream],
      )[0]!.body,
    ) as T[];
  }

  streams(prefix: string): string[] {
    return this.sql
      .query<{stream: string}>(
        'select distinct stream from log_entries where left(stream, length($1)) = $1 order by stream',
        [prefix],
      )
      .map(r => r.stream);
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

  /** Map order is recency order. */
  private readonly texts = new Map<string, CachedText>();
  private textChars = 0;
  /** Threads whose `thread_journal` is known to be empty, so repeated reads don't scan the journal table. */
  private readonly emptyJournals = new Set<string>();

  constructor(
    private readonly sql: SyncSql,
    private readonly budget = THREAD_TEXT_BUDGET,
  ) {}

  read(id: string): ThreadData {
    return {
      history: this.readHistory(id),
      events: this.readEvents(id),
    };
  }

  readEvents(id: string): CoreEvent[] {
    const version = this.meta(id).version;
    if (version === 0) return [];
    const cached = this.cachedText(id);
    if (cached?.events !== undefined)
      return JSON.parse(cached.events) as CoreEvent[];

    const events = this.bodyRows('thread_events', id);
    this.keepText(id, {
      version,
      ...(cached?.messages !== undefined && {messages: cached.messages}),
      events,
    });

    return JSON.parse(events) as CoreEvent[];
  }

  readHistory(id: string): History {
    const version = this.meta(id).version;
    if (version === 0) return [];
    const cached = this.cachedText(id);
    if (cached?.messages !== undefined)
      return unpackHistory(
        JSON.parse(cached.messages) as ThreadData['history'],
      );

    const messages = this.bodyRows('thread_messages', id);
    this.keepText(id, {
      version,
      messages,
      ...(cached?.events !== undefined && {events: cached.events}),
    });

    return unpackHistory(JSON.parse(messages) as ThreadData['history']);
  }

  /** How the read cache stands, for benchmarks and tests. */
  cacheStats(): {threads: number; chars: number} {
    return {threads: this.texts.size, chars: this.textChars};
  }

  private cachedText(id: string): CachedText | undefined {
    const text = this.texts.get(id);
    if (!text) return undefined;

    if (text.version !== this.meta(id).version) {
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
  private bodyRows(
    table: 'thread_messages' | 'thread_events',
    id: string,
  ): string {
    const row = this.sql.query<{body: string}>(
      `select '[' || coalesce(string_agg(body::text, ',' order by idx), '') || ']' as body
       from ${table} where thread_id = $1`,
      [id],
    )[0]!;

    return row.body;
  }

  write(id: string, data: ThreadData): void {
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
      this.sql.transaction(() => {
        version = this.writeRows(id, messages, events, compacted, size);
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

    this.setMeta(id, {...this.meta(id), version, size});
    this.keepText(id, {
      version,
      messages: joinRows(messages),
      events: joinRows(events),
    });
  }

  /** Replaces what changed of a thread's rows; gives its new version. */
  private writeRows(
    id: string,
    messages: readonly Row[],
    events: readonly Row[],
    compacted: readonly CoreEvent[],
    size: number,
  ): number {
    const kept = this.kept.get(id) ?? this.keptHashes(id);
    this.rewrite('thread_messages', id, kept.messages, messages, () => []);
    this.rewrite('thread_events', id, kept.events, events, i => [
      (compacted[i] as {seq?: number} | undefined)?.seq ?? null,
    ]);

    return Number(
      this.sql.query<{version: string}>(
        `insert into thread_logs (thread_id, version, size) values ($1, nextval('versions'), $2)
         on conflict (thread_id) do update set version = excluded.version, size = excluded.size
         returning version::text as version`,
        [id, size],
      )[0]!.version,
    );
  }

  journal(id: string): JournalEntry[] {
    if (this.meta(id).journal === 0 || this.emptyJournals.has(id)) return [];
    const rows = this.sql
      .query<{body: JournalEntry}>(
        'select body from thread_journal where thread_id = $1 order by idx',
        [id],
      )
      .map(r => r.body);

    if (rows.length === 0) this.emptyJournals.add(id);

    return rows;
  }

  appendJournal(id: string, entry: JournalEntry): void {
    let journal = 0;

    this.sql.transaction(() => {
      this.sql.query(
        'insert into thread_journal (thread_id, body) values ($1, $2)',
        [id, JSON.stringify(entry)],
      );

      journal = this.bumpJournal(id);
    });

    this.emptyJournals.delete(id);
    this.setMeta(id, {...this.meta(id), journal});
  }

  clearJournal(id: string): void {
    let journal = 0;

    this.sql.transaction(() => {
      this.sql.query('delete from thread_journal where thread_id = $1', [id]);
      journal = this.bumpJournal(id);
    });

    this.emptyJournals.add(id);
    this.setMeta(id, {...this.meta(id), journal});
  }

  /** The data folder's lock lets one process at a time open the database, so no one else can be writing. */
  writtenElsewhere(): boolean {
    return false;
  }

  version(id: string): number {
    return this.meta(id).version;
  }

  eventsVersion(id: string): string {
    const m = this.meta(id);

    return `${m.version}:${m.journal}`;
  }

  size(id: string): number {
    return this.meta(id).size;
  }

  remove(id: string): void {
    this.sql.transaction(() => {
      for (const table of [
        'thread_messages',
        'thread_events',
        'thread_journal',
        'thread_logs',
      ])
        this.sql.query(`delete from ${table} where thread_id = $1`, [id]);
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
  }

  /** Every thread with a saved conversation or journal, for copying out. */
  ids(): string[] {
    return this.sql
      .query<{thread_id: string}>(
        'select thread_id from thread_logs order by thread_id',
      )
      .map(r => r.thread_id);
  }

  private meta(id: string): ThreadMeta {
    return this.allMetas().get(id) ?? NO_META;
  }

  private setMeta(id: string, meta: ThreadMeta): void {
    this.allMetas().set(id, meta);
  }

  private allMetas(): Map<string, ThreadMeta> {
    this.metas ??= new Map(
      this.sql
        .query<{
          thread_id: string;
          version: string;
          journal_version: string;
          size: string;
        }>(
          `select thread_id, version::text as version, journal_version::text as journal_version, size::text as size
           from thread_logs`,
        )
        .map(r => [
          r.thread_id,
          {
            version: Number(r.version),
            journal: Number(r.journal_version),
            size: Number(r.size),
          },
        ]),
    );

    return this.metas;
  }

  /** Gives the journal's new version. */
  private bumpJournal(id: string): number {
    // A thread with only a journal (its first turn still running) has no version yet: 0 until its first save.
    return Number(
      this.sql.query<{v: string}>(
        `insert into thread_logs (thread_id, version, journal_version) values ($1, 0, nextval('versions'))
         on conflict (thread_id) do update set journal_version = excluded.journal_version
         returning journal_version::text as v`,
        [id],
      )[0]!.v,
    );
  }

  private keptHashes(id: string): {messages: string[]; events: string[]} {
    const hashes = (table: string) =>
      this.sql
        .query<{hash: string}>(
          `select hash from ${table} where thread_id = $1 order by idx`,
          [id],
        )
        .map(r => r.hash);

    return {
      messages: hashes('thread_messages'),
      events: hashes('thread_events'),
    };
  }

  /** Replaces a thread's rows from the first that differs from what's kept. */
  private rewrite(
    table: 'thread_messages' | 'thread_events',
    id: string,
    kept: readonly string[],
    rows: readonly Row[],
    extra: (i: number) => SqlValue[],
  ): void {
    let from = 0;
    while (
      from < rows.length &&
      from < kept.length &&
      rows[from]!.hash === kept[from]
    )
      from++;
    if (from === rows.length && from === kept.length) return;

    if (from < kept.length)
      this.sql.query(
        `delete from ${table} where thread_id = $1 and idx >= $2`,
        [id, from],
      );

    const columns =
      table === 'thread_events'
        ? ['thread_id', 'idx', 'hash', 'body', 'seq']
        : ['thread_id', 'idx', 'hash', 'body'];

    insertRows(
      this.sql,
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
  sql: SyncSql;
}

/** Storage in a database; records go through `workspace` as given, e.g. split into account rows and host bindings. */
export function pgStorage(
  sql: SyncSql,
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
