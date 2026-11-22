import {existsSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

import {hostId} from '../../host-id';
import {copyStorage, type CopyCount} from '../copy-storage';
import {fileStorage, FileDocuments} from '../file-storage';
import {BindingBackend} from '../host-bindings';
import type {Storage} from '../storage';
import {migrate} from './migrations';
import {type PgStorage, pgStorage} from './pg-storage';
import {openPglite} from './sql';

/** The database's folder, inside the data folder. */
export const DATABASE_DIR = 'database';
/**
 * Present while the database holds the newest copy of the data, i.e. from the moment files were copied in until it
 * was copied back out. It's a file rather than a row so finding out costs no database start.
 */
const IN_USE = 'in-use';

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
  return existsSync(join(dataDir, DATABASE_DIR, IN_USE));
}

/** Opens the data folder's database, creating it and bringing its schema up to date as needed. */
export async function openDatabase(dataDir: string): Promise<PgStorage> {
  const dir = join(dataDir, DATABASE_DIR);
  mkdirSync(dir, {recursive: true, mode: 0o700});
  const sql = await openPglite(join(dir, 'pg'));
  migrate(sql);

  return pgStorage(sql, {
    workspace: records => new BindingBackend(records, hostId(dataDir)),
    mirror: {names: MIRRORED, to: new FileDocuments(dataDir)},
  });
}

/**
 * The storage for this start, with the `database` flag as given. Turning it on copies the files into the database
 * and leaves them as they were; turning it off copies the database back into the files. Either copy runs again after a
 * crash part way, since the in-use mark only changes once it's done.
 */
export async function openStorage(
  dataDir: string,
  database: boolean,
): Promise<OpenedStorage> {
  const mark = join(dataDir, DATABASE_DIR, IN_USE);
  const inUse = databaseInUse(dataDir);
  const files = fileStorage(dataDir);

  if (!database) {
    if (!inUse) return {storage: files, backend: 'files'};
    const db = await openDatabase(dataDir);
    const started = performance.now();

    try {
      const count = copyStorage(db, files);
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

  try {
    // What the database had is older than the files: they were the data since it was last turned off.
    const count = db.sql.transaction(() => {
      clearDatabase(db);

      return copyStorage(files, db);
    });

    writeFileSync(mark, `${new Date().toISOString()}\n`, {mode: 0o600});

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

function clearDatabase(db: PgStorage): void {
  db.sql.exec(
    'truncate records, documents, log_entries, thread_logs, thread_messages, thread_events, thread_journal',
  );

  db.documents.forget();
  db.threadLog.forget();
}
