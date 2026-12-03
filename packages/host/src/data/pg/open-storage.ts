import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {join} from 'node:path';

import {hostId} from '../../host-id';
import {copyStorage, type CopyCount} from '../copy-storage';
import {fileStorage, FileDocuments} from '../file-storage';
import {BindingBackend} from '../host-bindings';
import type {Storage} from '../storage';
import {LOCAL_PG_URL_ENV, openLocalPostgres} from './local-pg';
import {migrate} from './migrations';
import {type PgStorage, pgStorage} from './pg-storage';

/** The database's folder, inside the data folder. */
export const DATABASE_DIR = 'database';
/**
 * Present while the database holds the newest copy of the data, i.e. from the moment files were copied in until it
 * was copied back out. It's a file rather than a row so finding out costs no database start. It notes how the files
 * looked when they were copied in (`InUseMark`), so files written afterwards are noticed.
 */
const IN_USE = 'in-use';
/** Where a database that turned out to be older than the files is kept, in case it held anything worth rescuing. */
const SET_ASIDE = 'pg-set-aside';
/**
 * The file that shows whether anything wrote the files since they were copied in. With the database on, nothing
 * writes it; an app that runs on files (an older version, or this one with the flag off) rewrites it at the start and
 * end of every turn.
 */
const WATCHED = 'workspace.json';

interface InUseMark {
  at: string;
  /** `WATCHED`'s modified time and size when the files were copied in; null when there was none. */
  files: {mtimeMs: number; size: number} | null;
}

/**
 * Where the newest data is: in the files, in the database, or in files written after the database took them over,
 * as when an older version of the app ran on the data folder meanwhile. Then the files win.
 */
export type DataState = 'files' | 'database' | 'files-newer';

/**
 * Documents also kept as files while the database is on, because main reads them before any host starts: the feature
 * flags in settings.json decide whether to start the server and the database at all.
 */
const MIRRORED = ['settings.json'];

export interface OpenedStorage {
  storage: Storage;
  /** Where the data is: `database` or `files`. */
  backend: 'database' | 'files';
  /** What was copied while opening, when the flag changed since the last start. */
  copied?: {
    direction: 'files → database' | 'database → files';
    count: CopyCount;
    ms: number;
  };
}

/** Whether the data folder's database holds the newest data, which has to be copied back before files are used. */
export function databaseInUse(dataDir: string): boolean {
  return dataState(dataDir) === 'database';
}

/** Where the data folder's newest data is (`DataState`). */
export function dataState(dataDir: string): DataState {
  let text: string;

  try {
    text = readFileSync(join(dataDir, DATABASE_DIR, IN_USE), 'utf8');
  } catch {
    return 'files';
  }

  const now = watched(dataDir);
  let mark: Partial<InUseMark> | null = null;

  try {
    mark = JSON.parse(text) as Partial<InUseMark>;
  } catch {
    // Marks from before they noted the files held only the time of the copy.
  }

  if (mark && typeof mark === 'object' && 'files' in mark) {
    const was = mark.files ?? null;
    if (!now) return 'database';
    if (!was) return 'files-newer';

    return now.mtimeMs === was.mtimeMs && now.size === was.size
      ? 'database'
      : 'files-newer';
  }

  const at = Date.parse(text.trim());

  return now && Number.isFinite(at) && now.mtimeMs > at
    ? 'files-newer'
    : 'database';
}

function watched(dataDir: string): InUseMark['files'] {
  try {
    const s = statSync(join(dataDir, WATCHED));

    return {mtimeMs: s.mtimeMs, size: s.size};
  } catch {
    return null;
  }
}

/** Opens the data folder's database, creating it and bringing its schema up to date as needed. */
export async function openDatabase(dataDir: string): Promise<PgStorage> {
  const dir = join(dataDir, DATABASE_DIR);
  mkdirSync(dir, {recursive: true, mode: 0o700});
  const pgDir = join(dir, 'pg');
  const sharedLocalPg = Boolean(process.env[LOCAL_PG_URL_ENV]?.trim());
  const sql = await openLocalPostgres(pgDir);

  try {
    await migrate(sql);
  } catch (err) {
    await sql.close().catch(() => {});
    throw err;
  }

  return pgStorage(sql, {
    workspace: records => new BindingBackend(records, hostId(dataDir)),
    mirror: {names: MIRRORED, to: new FileDocuments(dataDir)},
    canFullVacuum: !sharedLocalPg,
  });
}

/**
 * The storage for this start, with the `database` flag as given. Turning it on copies the files into the database
 * and leaves them as they were; turning it off copies the database back into the files. Either copy runs again after a
 * crash part way, since the in-use mark only changes once it's done.
 *
 * Files written after the database took over (`files-newer`) are the newest data: turning on copies them in again, with
 * the old database set aside rather than lost, and turning off keeps them instead of copying the database over them.
 */
export async function openStorage(
  dataDir: string,
  database: boolean,
): Promise<OpenedStorage> {
  const mark = join(dataDir, DATABASE_DIR, IN_USE);
  const state = dataState(dataDir);
  const inUse = state === 'database';
  const files = fileStorage(dataDir);

  if (state === 'files-newer') {
    console.error(
      'The files changed after the database took them over; using the files.',
    );

    if (database) setAside(dataDir);
    rmSync(mark, {force: true});
  }

  if (!database) {
    if (!inUse) return {storage: files, backend: 'files'};
    const db = await openDatabase(dataDir);
    const started = performance.now();

    try {
      const count = await copyStorage(db, files);
      rmSync(mark, {force: true});

      return {
        storage: files,
        backend: 'files',
        copied: {
          direction: 'database → files',
          count,
          ms: performance.now() - started,
        },
      };
    } finally {
      await db.close();
    }
  }

  const db = await openDatabase(dataDir);
  if (inUse) return {storage: db, backend: 'database'};
  const started = performance.now();
  const before = watched(dataDir);

  try {
    // What the database had is older than the files: they were the data since it was last turned off.
    // Run inside a transaction on `tx`, using a temporary `pgStorage(tx, ...)` so copy writes don't deadlock on
    // PgliteSql's outer queue.
    const count = await db.sql.transaction(async tx => {
      await clearDatabase(db, tx);
      const txDb = pgStorage(tx, {
        workspace: records => new BindingBackend(records, hostId(dataDir)),
        mirror: {names: MIRRORED, to: new FileDocuments(dataDir)},
      });

      const copied = await copyStorage(files, txDb);
      db.documents.forget();
      db.threadLog.forget();

      return copied;
    });

    const noted: InUseMark = {at: new Date().toISOString(), files: before};
    writeFileSync(mark, `${JSON.stringify(noted)}\n`, {mode: 0o600});

    return {
      storage: db,
      backend: 'database',
      copied: {
        direction: 'files → database',
        count,
        ms: performance.now() - started,
      },
    };
  } catch (err) {
    await db.close();
    throw err;
  }
}

/** Moves an out-of-date database out of the way, replacing one set aside before. */
function setAside(dataDir: string): void {
  const dir = join(dataDir, DATABASE_DIR);
  const pg = join(dir, 'pg');
  if (!existsSync(pg)) return;
  rmSync(join(dir, SET_ASIDE), {recursive: true, force: true});
  renameSync(pg, join(dir, SET_ASIDE));
}

async function clearDatabase(db: PgStorage, sql = db.sql): Promise<void> {
  await sql.exec(
    'truncate records, documents, log_entries, thread_logs, thread_messages, thread_events, thread_journal, memories, memory_proposals',
  );

  await sql.query(
    `delete from meta where account_id = $1 and key = 'memories_table_migrated'`,
    [db.accountId],
  );

  db.documents.forget();
  db.threadLog.forget();
}
