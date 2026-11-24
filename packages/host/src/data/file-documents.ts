import {mkdirSync, readdirSync, readFileSync, renameSync} from 'node:fs';
import {dirname, join} from 'node:path';

import {
  appendLinesDurable,
  readLines,
  writeFileAtomic,
} from '../stores/durable-file';
import {fileVersion} from '../stores/file-version';
import type {DocumentStorage, DocumentStore, EntryLog} from './storage';

/** Documents as files in the data folder, each replaced whole and private to the user. */
export class FileDocuments implements DocumentStore {
  constructor(readonly dataDir: string) {}

  read(name: string): string | undefined {
    try {
      return readFileSync(this.path(name), 'utf8');
    } catch {
      return undefined;
    }
  }

  write(name: string, text: string): void {
    const path = this.path(name);
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    writeFileAtomic(path, text);
  }

  version(name: string): number {
    return fileVersion(this.path(name));
  }

  setAside(name: string, reason: string): void {
    const path = this.path(name);
    const aside = `${path}.corrupt-${Date.now()}`;
    console.error(
      `${path} couldn't be read (${reason}); moved it to ${aside}.`,
    );

    try {
      renameSync(path, aside);
    } catch {}
  }

  private path(name: string): string {
    return join(this.dataDir, name);
  }
}

/** Logs as JSON Lines files, each append flushed to disk before it returns. */
export class FileEntryLog implements EntryLog {
  constructor(readonly dataDir: string) {}

  append(stream: string, entries: readonly unknown[]): void {
    if (entries.length === 0) return;
    const path = join(this.dataDir, stream);
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    appendLinesDurable(
      path,
      entries.map(e => JSON.stringify(e)),
    );
  }

  replace(stream: string, entries: readonly unknown[]): void {
    const path = join(this.dataDir, stream);
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    writeFileAtomic(path, entries.map(e => `${JSON.stringify(e)}\n`).join(''));
  }

  read<T>(stream: string): T[] {
    return readLines<T>(join(this.dataDir, stream));
  }

  streams(prefix: string): string[] {
    const dir = prefix.includes('/')
      ? prefix.slice(0, prefix.lastIndexOf('/'))
      : '';

    let names: string[];

    try {
      names = readdirSync(join(this.dataDir, dir));
    } catch {
      return [];
    }

    return names
      .map(n => (dir ? `${dir}/${n}` : n))
      .filter(n => n.startsWith(prefix) && n.endsWith('.jsonl'))
      .sort();
  }
}

/** The documents and logs to keep a store in: given as such, or files in a data folder. */
export function documentStorage(
  where: string | DocumentStorage,
): DocumentStorage {
  return typeof where === 'string'
    ? {documents: new FileDocuments(where), logs: new FileEntryLog(where)}
    : where;
}
