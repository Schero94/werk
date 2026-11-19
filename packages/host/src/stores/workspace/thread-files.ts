import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import {dirname, join} from 'node:path';

import type {AgentRecord, AgentStore} from '@n8n-loop/core';
import type {CoreEvent} from '@n8n-loop/protocol';

import {type JournalEntry, recoverThread} from '../../threads/thread-recovery';
import {TurnHistory} from '../../threads/turn-history';
import {appendLineDurable, readLines, writeFileAtomic} from '../durable-file';
import {fileVersion} from '../file-version';
import {packHistory, unpackHistory} from '../thread-packing';
import type {History, ThreadData} from './types';

/** How recently another copy of the app must have written a turn's journal for the turn to count as still running. */
const LIVE_JOURNAL_MS = 30 * 60_000;

/**
 * How often a running subagent's record is written at most. It's saved after every tool result, whole, and a busy one
 * with a long record would otherwise rewrite and flush megabytes many times a second, blocking the main process.
 * The first save and the last (once it has finished) go straight to disk; a crash loses at most this much progress.
 */
const AGENT_SAVE_MS = 1000;

/** Where a thread's things are kept, by kind. */
export interface ThreadDirs {
  attachments: string;
  agents: string;
  turns: string;
  imported: string;
}

/**
 * Each thread's own files in the threads folder: its conversation, a running turn's journal, attachments, subagent
 * records, turn history and what an import brought. Knows nothing of which threads exist; the caller checks.
 */
export class ThreadFiles {
  /** Subagent records waiting for their next write, by file: see AGENT_SAVE_MS. */
  private readonly agentSaves = new Map<
    string,
    {record: AgentRecord | null; timer: NodeJS.Timeout}
  >();

  constructor(readonly dir: string) {
    mkdirSync(dir, {recursive: true});
  }

  dirs(id: string): ThreadDirs {
    return {
      attachments: this.attachmentsDir(id),
      agents: this.agentsDir(id),
      turns: this.turnsDir(id),
      imported: this.importedDir(id),
    };
  }

  /** Where a thread's attached files are copied. */
  attachmentsDir(id: string): string {
    return join(this.dir, id);
  }

  /** What an imported thread brought with it: the exporter's manifest, settings and Context snapshot. */
  importedDir(id: string): string {
    return join(this.dir, `${id}.imported`);
  }

  /** Each of the thread's turns' changes to its files, to rebuild them elsewhere. */
  turnHistory(id: string): TurnHistory {
    return new TurnHistory(this.turnsDir(id), id);
  }

  /** Whether a turn was running when the app last stopped, in this copy of the app: its journal is still there. */
  interrupted(id: string): boolean {
    if (!existsSync(this.journalFile(id))) return false;
    const journal = this.journal(id);

    return journal.length > 0 && !this.writtenElsewhere(id, journal);
  }

  /** A running turn's steps so far. */
  journal(id: string): JournalEntry[] {
    return readLines<JournalEntry>(this.journalFile(id));
  }

  /** Whether another running copy of the app is writing this turn's journal right now. */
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

  /**
   * The thread as last saved. When a turn was running as the app quit or crashed, its journal is replayed so the steps it
   * finished are kept, the turn is marked interrupted, and the result is saved in place of the journal.
   */
  load(
    id: string,
    save: (data: ThreadData) => void = data => this.write(id, data),
  ): ThreadData {
    const saved = this.read(id);
    const journal = this.journal(id);
    // Another running copy of the app is writing this turn right now; show what's saved without closing it.
    if (this.writtenElsewhere(id, journal)) return saved;
    const {recovered, ...data} = recoverThread(saved, journal);
    if (recovered) save(data);
    if (journal.length) this.clearJournal(id);

    return data;
  }

  /** The thread's events with a running turn's journal, read only: nothing is recovered or saved. */
  peekEvents(id: string): CoreEvent[] {
    return recoverThread(this.read(id), this.journal(id)).events;
  }

  /** The thread's history as saved, read only; a running turn's journal isn't replayed. */
  peekHistory(id: string): History {
    return this.read(id).history;
  }

  /** The version of the thread's file, to tell whether another copy of the app saved it. */
  version(id: string): number {
    return fileVersion(this.threadFile(id));
  }

  /** The size of the thread's file in bytes, 0 if it doesn't exist: roughly how much memory it takes loaded. */
  size(id: string): number {
    try {
      return statSync(this.threadFile(id)).size;
    } catch {
      return 0;
    }
  }

  /** The version of the thread's file and its journal together: what peekEvents reads. */
  eventsVersion(id: string): string {
    return `${fileVersion(this.threadFile(id))}:${fileVersion(this.journalFile(id))}`;
  }

  /** Saves the whole thread, atomically. */
  write(id: string, data: ThreadData): void {
    writeFileAtomic(
      this.threadFile(id),
      JSON.stringify({
        history: packHistory(data.history),
        events: compactEvents(data.events),
      }),
    );
  }

  /** Saves a running turn's progress, flushed to disk before it returns. */
  appendJournal(id: string, entry: JournalEntry): void {
    appendLineDurable(
      this.journalFile(id),
      JSON.stringify({...entry, pid: process.pid}),
    );
  }

  clearJournal(id: string): void {
    rmSync(this.journalFile(id), {force: true});
  }

  /** Copies what a fork keeps of its source: attachments and subagents, and an import's files when it was one. */
  copyForFork(sourceId: string, id: string, imported: boolean): void {
    const attachments = this.attachmentsDir(sourceId);
    if (existsSync(attachments))
      cpSync(attachments, this.attachmentsDir(id), {recursive: true});
    // Subagent transcripts too, so the fork can show them and resume an interrupted one.
    const agents = this.agentsDir(sourceId);
    this.flushAgentSaves(agents);
    if (existsSync(agents))
      cpSync(agents, this.agentsDir(id), {recursive: true});
    const importedDir = this.importedDir(sourceId);
    if (imported && existsSync(importedDir))
      cpSync(importedDir, this.importedDir(id), {recursive: true});
  }

  /** Removes everything kept for the thread. */
  remove(id: string): void {
    this.turnHistory(id).remove();
    rmSync(this.threadFile(id), {force: true});
    rmSync(this.journalFile(id), {force: true});
    rmSync(this.attachmentsDir(id), {recursive: true, force: true});
    this.dropAgentSaves(this.agentsDir(id));
    rmSync(this.agentsDir(id), {recursive: true, force: true});
    rmSync(this.importedDir(id), {recursive: true, force: true});
  }

  /** Removes what a failed import left behind. */
  removeImport(id: string): void {
    const dirs = this.dirs(id);

    for (const dir of [
      dirs.attachments,
      dirs.agents,
      dirs.turns,
      dirs.imported,
    ])
      rmSync(dir, {recursive: true, force: true});
    rmSync(this.threadFile(id), {force: true});
  }

  /**
   * Everything stored for a thread, as it stands on disk, for exporting it: the saved file and a running turn's journal
   * as they are (nothing is recovered), and its folders.
   */
  sources(
    id: string,
  ): ThreadDirs & {saved: ThreadData; journal: JournalEntry[]} {
    this.flushAgentSaves(this.agentsDir(id));

    return {saved: this.read(id), journal: this.journal(id), ...this.dirs(id)};
  }

  /** Where a thread's subagents keep their records, one file each. */
  agentStore(threadId: string): AgentStore {
    const file = (agentId: string) => {
      if (!/^[\w-]{1,100}$/.test(agentId))
        throw new Error(`Invalid subagent id "${agentId}".`);

      return join(this.agentsDir(threadId), `${agentId}.json`);
    };

    const write = (path: string, record: AgentRecord) => {
      mkdirSync(this.agentsDir(threadId), {recursive: true});
      writeFileAtomic(path, JSON.stringify(record));
    };

    return {
      load: agentId => {
        const path = file(agentId);
        this.flushAgentSave(path);

        try {
          return JSON.parse(readFileSync(path, 'utf8')) as AgentRecord;
        } catch {
          return undefined;
        }
      },
      save: record => {
        const path = file(record.id);
        const waiting = this.agentSaves.get(path);

        // Finished: written now, along with anything waiting.
        if (record.status !== 'running') {
          if (waiting) clearTimeout(waiting.timer);
          this.agentSaves.delete(path);
          write(path, record);

          return;
        }

        // Saved recently: the latest state goes when the wait is over. The caller goes on adding events to the record
        // and replaces its history at each checkpoint, so a shallow copy keeps the two matching.
        if (waiting) {
          waiting.record = {...record, events: [...record.events]};

          return;
        }

        write(path, record);
        const timer = setTimeout(
          () => this.flushAgentSave(path),
          AGENT_SAVE_MS,
        );

        timer.unref?.();
        this.agentSaves.set(path, {record: null, timer});
      },
    };
  }

  /** Writes the subagent records waiting for their turn, all of them (e.g. before the app quits) or those in `dir`. */
  flushAgentSaves(dir?: string): void {
    // Deleting entries while iterating a Map is safe.
    for (const path of this.agentSaves.keys())
      if (!dir || dirname(path) === dir) this.flushAgentSave(path);
  }

  /** Writes a subagent record waiting for its turn, if there is one. */
  private flushAgentSave(path: string): void {
    const waiting = this.agentSaves.get(path);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.agentSaves.delete(path);
    if (!waiting.record) return;

    try {
      mkdirSync(dirname(path), {recursive: true});
      writeFileAtomic(path, JSON.stringify(waiting.record));
    } catch (err) {
      console.error(`Couldn't save the subagent record ${path}:`, err);
    }
  }

  /** Forgets the subagent records waiting in `dir`, which is being removed. */
  private dropAgentSaves(dir: string): void {
    for (const [path, waiting] of this.agentSaves) {
      if (dirname(path) !== dir) continue;
      clearTimeout(waiting.timer);
      this.agentSaves.delete(path);
    }
  }

  private read(id: string): ThreadData {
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

  private threadFile(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  /** A running turn's steps, one line each, until the turn finishes and the thread's file takes them in. */
  private journalFile(id: string): string {
    return join(this.dir, `${id}.journal.jsonl`);
  }

  private turnsDir(id: string): string {
    return join(this.dir, `${id}.turns`);
  }

  private agentsDir(id: string): string {
    return join(this.dir, `${id}.agents`);
  }
}

/** Drops streamed tool output that a later `tool.finished` repeats, and merges consecutive text deltas. */
function compactEvents(events: CoreEvent[]): CoreEvent[] {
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
