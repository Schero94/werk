import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import {join} from 'node:path';

import type {CoreEvent} from '@n8n-loop/protocol';

import type {JournalEntry} from '../../threads/thread-recovery';
import {appendLineDurable, readLines, writeFileAtomic} from '../durable-file';
import {fileVersion} from '../file-version';
import {packHistory, unpackHistory} from '../thread-packing';
import type {ThreadData} from './types';

/** How recently another copy of the app must have written a turn's journal for the turn to count as still running. */
const LIVE_JOURNAL_MS = 30 * 60_000;

/**
 * A thread's conversation: its history and events as of the last finished turn, and a running turn's journal of steps
 * since. Attachments, subagent records and turn history are files beside it (see ThreadFiles), not part of the log.
 */
export interface ThreadLog {
  /** The thread as last saved; empty when it has nothing saved. */
  read(id: string): ThreadData;
  /** Saves the whole thread; backends that can keep only what's new do. */
  write(id: string, data: ThreadData): void;
  /** A running turn's steps so far, in order. */
  journal(id: string): JournalEntry[];
  /** Saves a running turn's step; it's kept before this returns. */
  appendJournal(id: string, entry: JournalEntry): void;
  clearJournal(id: string): void;
  /** Whether another running copy of the app is writing this turn's journal right now. */
  writtenElsewhere(id: string, journal: JournalEntry[]): boolean;
  /** Changes whenever the saved thread does, to tell whether another copy of the app saved it. */
  version(id: string): number;
  /** Changes whenever the saved thread or its journal does. */
  eventsVersion(id: string): string;
  /** Roughly how many bytes the saved thread takes; 0 when it has none. */
  size(id: string): number;
  remove(id: string): void;
}

/** Each thread's log as `<id>.json`, rewritten whole at the end of a turn, and `<id>.journal.jsonl` while one runs. */
export class FileThreadLog implements ThreadLog {
  constructor(readonly dir: string) {}

  read(id: string): ThreadData {
    const path = this.threadFile(id);
    let text: string;

    try {
      text = readFileSync(path, 'utf8');
    } catch {
      return {history: [], events: []};
    }

    try {
      const data = JSON.parse(text) as Partial<ThreadData>;

      return {
        history: unpackHistory(data.history ?? []),
        events: data.events ?? [],
      };
    } catch (err) {
      // Never overwrite what can't be read: move it aside, where it can still be rescued by hand.
      const aside = join(this.dir, `${id}.corrupt-${Date.now()}.json`);
      console.error(
        `Thread ${id} couldn't be read (${(err as Error).message}); moved it to ${aside}.`,
      );

      renameSync(path, aside);

      return {history: [], events: []};
    }
  }

  write(id: string, data: ThreadData): void {
    mkdirSync(this.dir, {recursive: true});
    writeFileAtomic(
      this.threadFile(id),
      JSON.stringify({
        history: packHistory(data.history),
        events: compactEvents(data.events),
      }),
    );
  }

  journal(id: string): JournalEntry[] {
    if (!existsSync(this.journalFile(id))) return [];

    return readLines<JournalEntry>(this.journalFile(id));
  }

  appendJournal(id: string, entry: JournalEntry): void {
    mkdirSync(this.dir, {recursive: true});
    appendLineDurable(
      this.journalFile(id),
      JSON.stringify({...entry, pid: process.pid}),
    );
  }

  clearJournal(id: string): void {
    rmSync(this.journalFile(id), {force: true});
  }

  writtenElsewhere(id: string, journal: JournalEntry[]): boolean {
    const writer = journal.at(-1)?.pid;
    // A recent write is required too, as a process id may have been reused by now.
    const recent =
      Date.now() - fileVersion(this.journalFile(id)) < LIVE_JOURNAL_MS;

    return (
      writer !== undefined &&
      writer !== process.pid &&
      recent &&
      isAlive(writer)
    );
  }

  version(id: string): number {
    return fileVersion(this.threadFile(id));
  }

  eventsVersion(id: string): string {
    return `${fileVersion(this.threadFile(id))}:${fileVersion(this.journalFile(id))}`;
  }

  size(id: string): number {
    try {
      return statSync(this.threadFile(id)).size;
    } catch {
      return 0;
    }
  }

  remove(id: string): void {
    rmSync(this.threadFile(id), {force: true});
    rmSync(this.journalFile(id), {force: true});
  }

  private threadFile(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  /** A running turn's steps, one line each, until the turn finishes and the thread's file takes them in. */
  private journalFile(id: string): string {
    return join(this.dir, `${id}.journal.jsonl`);
  }
}

/**
 * Keeps each thread's log in memory, copied in and out as a database would; for tests, and the reference the other
 * backends are checked against.
 */
export class MemoryThreadLog implements ThreadLog {
  private readonly saved = new Map<string, {data: ThreadData; rev: number}>();
  private readonly journals = new Map<string, JournalEntry[]>();
  private journalRevs = new Map<string, number>();

  read(id: string): ThreadData {
    const saved = this.saved.get(id);

    return saved ? structuredClone(saved.data) : {history: [], events: []};
  }

  write(id: string, data: ThreadData): void {
    const rev = (this.saved.get(id)?.rev ?? 0) + 1;
    this.saved.set(id, {data: structuredClone(data), rev});
  }

  journal(id: string): JournalEntry[] {
    return structuredClone(this.journals.get(id) ?? []);
  }

  appendJournal(id: string, entry: JournalEntry): void {
    const journal = this.journals.get(id) ?? [];
    journal.push(structuredClone(entry));
    this.journals.set(id, journal);
    this.journalRevs.set(id, (this.journalRevs.get(id) ?? 0) + 1);
  }

  clearJournal(id: string): void {
    this.journals.delete(id);
    this.journalRevs.set(id, (this.journalRevs.get(id) ?? 0) + 1);
  }

  writtenElsewhere(): boolean {
    return false;
  }

  version(id: string): number {
    return this.saved.get(id)?.rev ?? 0;
  }

  eventsVersion(id: string): string {
    return `${this.version(id)}:${this.journalRevs.get(id) ?? 0}`;
  }

  size(id: string): number {
    const saved = this.saved.get(id);

    return saved ? JSON.stringify(saved.data).length : 0;
  }

  remove(id: string): void {
    this.saved.delete(id);
    this.journals.delete(id);
  }
}

/** Drops streamed tool output that a later `tool.finished` repeats, and merges consecutive text deltas. */
export function compactEvents(events: CoreEvent[]): CoreEvent[] {
  const finished = new Set(
    events.flatMap(e =>
      e.type === 'tool.finished' && e.output !== undefined ? [e.callId] : [],
    ),
  );

  const out: CoreEvent[] = [];

  for (const e of events) {
    if (e.type === 'tool.output' && finished.has(e.callId)) continue;
    const last = out.at(-1);

    if (e.type === 'assistant.delta' && last?.type === 'assistant.delta') {
      // The merged delta takes the last seq it covers: a client that saw it has seen all of it.
      out[out.length - 1] = {...last, text: last.text + e.text, seq: e.seq};
      continue;
    }

    out.push(e);
  }

  return out;
}

/** Whether a process is running, e.g. another copy of the app. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}
