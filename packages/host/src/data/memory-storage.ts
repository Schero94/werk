import type {ThreadLog} from '../stores/workspace/thread-log';
import type {ThreadData} from '../stores/workspace/types';
import type {JournalEntry} from '../threads/thread-recovery';
import {MemoryBackend} from './memory-backend';
import type {DocumentStore, EntryLog, Storage} from './storage';

/** Documents in memory only. */
export class MemoryDocuments implements DocumentStore {
  readonly docs = new Map<string, {text: string; version: number}>();
  private next = 1;

  read(name: string): string | undefined {
    return this.docs.get(name)?.text;
  }

  write(name: string, text: string): void {
    this.docs.set(name, {text, version: this.next++});
  }

  version(name: string): number {
    return this.docs.get(name)?.version ?? 0;
  }

  names(): string[] {
    return [...this.docs.keys()].filter(n => !n.includes('.corrupt-')).sort();
  }

  setAside(name: string, reason: string): void {
    const doc = this.docs.get(name);
    if (!doc) return;
    console.error(`${name} couldn't be read (${reason}); set it aside.`);
    this.docs.set(`${name}.corrupt-${Date.now()}`, doc);
    this.docs.delete(name);
  }
}

/** Logs in memory only, each entry copied as if it had been written out and read back. */
export class MemoryEntryLog implements EntryLog {
  readonly logs = new Map<string, string[]>();

  append(stream: string, entries: readonly unknown[]): void {
    if (entries.length === 0) return;
    const lines = this.logs.get(stream) ?? [];
    for (const e of entries) lines.push(JSON.stringify(e));
    this.logs.set(stream, lines);
  }

  replace(stream: string, entries: readonly unknown[]): void {
    this.logs.set(
      stream,
      entries.map(e => JSON.stringify(e)),
    );
  }

  read<T>(stream: string): T[] {
    return (this.logs.get(stream) ?? []).map(l => JSON.parse(l) as T);
  }

  streams(prefix: string): string[] {
    return [...this.logs.keys()].filter(s => s.startsWith(prefix)).sort();
  }
}

/** Threads' conversations in memory only. */
export class MemoryThreadLog implements ThreadLog {
  private readonly threads = new Map<string, {data: string; version: number}>();
  private readonly journals = new Map<
    string,
    {lines: string[]; version: number}
  >();
  private next = 1;

  read(id: string): ThreadData {
    const saved = this.threads.get(id);

    return saved
      ? (JSON.parse(saved.data) as ThreadData)
      : {history: [], events: []};
  }

  write(id: string, data: ThreadData): void {
    this.threads.set(id, {data: JSON.stringify(data), version: this.next++});
  }

  journal(id: string): JournalEntry[] {
    return (this.journals.get(id)?.lines ?? []).map(
      l => JSON.parse(l) as JournalEntry,
    );
  }

  appendJournal(id: string, entry: JournalEntry): void {
    const lines = this.journals.get(id)?.lines ?? [];
    lines.push(JSON.stringify(entry));
    this.journals.set(id, {lines, version: this.next++});
  }

  clearJournal(id: string): void {
    this.journals.set(id, {lines: [], version: this.next++});
  }

  writtenElsewhere(): boolean {
    return false;
  }

  version(id: string): number {
    return this.threads.get(id)?.version ?? 0;
  }

  eventsVersion(id: string): string {
    return `${this.version(id)}:${this.journals.get(id)?.version ?? 0}`;
  }

  size(id: string): number {
    return this.threads.get(id)?.data.length ?? 0;
  }

  ids(): string[] {
    return [
      ...new Set([...this.threads.keys(), ...this.journals.keys()]),
    ].sort();
  }

  remove(id: string): void {
    this.threads.delete(id);
    this.journals.delete(id);
  }
}

/**
 * Everything in memory: the reference the other backends are checked against, and how tests run a host that saves
 * nothing but blobs to its data folder.
 */
export function memoryStorage(): Storage & {
  documents: MemoryDocuments;
  logs: MemoryEntryLog;
} {
  return {
    workspace: new MemoryBackend(),
    threadLog: new MemoryThreadLog(),
    documents: new MemoryDocuments(),
    logs: new MemoryEntryLog(),
    accountMcp: true,
    close: () => Promise.resolve(),
  };
}
