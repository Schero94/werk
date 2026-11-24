import {WORKSPACE_COLLECTIONS} from '../stores/workspace/workspace-records';
import type {Storage} from './storage';

/** Every document a host keeps, by name; a test checks the stores use no other. */
export const DOCUMENT_NAMES = [
  'settings.json',
  'auth.json',
  'view-state.json',
  'bots.json',
  'mcp/servers.json',
  'memory/memory.json',
  'memory/reads.json',
  'memory/watch.json',
  'memory/evidence.json',
  'memory/moment-words.json',
  'memory/dreaming.json',
  'memory/imported.json',
  'usage/imported.json',
] as const;

/** Where a host's logs are; every stream starts with one of these. */
export const LOG_PREFIXES = ['memory/', 'usage/'] as const;

/** Storage that can list what it holds, which a database can and a folder of files only by knowing the names. */
interface Listing {
  documents: {names?(): string[]};
  threadLog: {ids?(): string[]};
}

export interface CopyCount {
  records: number;
  documents: number;
  logEntries: number;
  threads: number;
  journalEntries: number;
}

/**
 * Copies everything `from` keeps into `to`, replacing what `to` had under the same names: records, documents, logs,
 * and each thread's conversation and journal. Blobs aren't part of Storage and stay where they are. Used to turn the
 * database on (files → database) and off again (database → files); `from` is only read.
 */
export function copyStorage(from: Storage, to: Storage): CopyCount {
  const count: CopyCount = {
    records: 0,
    documents: 0,
    logEntries: 0,
    threads: 0,
    journalEntries: 0,
  };

  for (const {kind} of WORKSPACE_COLLECTIONS) {
    const rows = from.workspace.load(kind) as {id: string}[];
    to.workspace.write({
      [kind]: {put: rows, delete: [], order: rows.map(r => r.id)},
    });

    count.records += rows.length;
  }

  const listing = from as Storage & Listing;

  const names = new Set<string>([
    ...DOCUMENT_NAMES,
    ...(listing.documents.names?.() ?? []),
  ]);

  for (const name of names) {
    const text = from.documents.read(name);
    if (text === undefined) continue;
    to.documents.write(name, text);
    count.documents++;
  }

  const streams = new Set(LOG_PREFIXES.flatMap(p => from.logs.streams(p)));

  for (const stream of streams) {
    const entries = from.logs.read(stream);
    to.logs.replace(stream, entries);
    count.logEntries += entries.length;
  }

  const threads = new Set([
    ...(from.workspace.load('threads') as {id: string}[]).map(t => t.id),
    ...(listing.threadLog.ids?.() ?? []),
  ]);

  for (const id of threads) {
    const journal = from.threadLog.journal(id);

    if (from.threadLog.version(id) !== 0) {
      to.threadLog.write(id, from.threadLog.read(id));
      count.threads++;
    }

    to.threadLog.clearJournal(id);
    for (const entry of journal) to.threadLog.appendJournal(id, entry);
    count.journalEntries += journal.length;
  }

  return count;
}
