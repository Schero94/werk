import {cpSync, existsSync, mkdirSync, readFileSync, rmSync} from 'node:fs';
import {dirname, join} from 'node:path';

import type {AgentRecord, AgentStore} from '@n8n-loop/core';
import type {CoreEvent} from '@n8n-loop/protocol';

import {type JournalEntry, recoverThread} from '../../threads/thread-recovery';
import {TurnHistory} from '../../threads/turn-history';
import {writeFileAtomic} from '../durable-file';
import {FileThreadLog, type ThreadLog} from './thread-log';
import type {History, ThreadData} from './types';

/**
 * How often a running subagent's record is written at most. It's saved after every tool result, whole, and a busy one
 * with a long record would otherwise rewrite and flush megabytes many times a second, blocking the main process.
 * The first save and the last (once it has finished) go straight to disk; a crash loses at most this much progress.
 */
const AGENT_SAVE_MS = 1000;

/** Where a thread's attached files are kept in a data folder; for main, which serves them without the host. */
export function threadAttachmentsDir(dataDir: string, id: string): string {
  return join(dataDir, 'threads', id);
}

/** Where a thread's things are kept, by kind. */
export interface ThreadDirs {
  attachments: string;
  agents: string;
  turns: string;
  imported: string;
}

/**
 * Each thread's own things: its conversation and a running turn's journal (in its ThreadLog), and in the threads
 * folder its attachments, subagent records, turn history and what an import brought. Knows nothing of which threads
 * exist; the caller checks.
 */
export class ThreadFiles {
  /** Subagent records waiting for their next write, by file: see AGENT_SAVE_MS. */
  private readonly agentSaves = new Map<
    string,
    {record: AgentRecord | null; timer: NodeJS.Timeout}
  >();

  constructor(
    readonly dir: string,
    /** Where conversations are kept; files in `dir` when absent. */
    readonly log: ThreadLog = new FileThreadLog(dir),
  ) {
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
    const journal = this.log.journal(id);

    return journal.length > 0 && !this.log.writtenElsewhere(id, journal);
  }

  /** A running turn's steps so far. */
  journal(id: string): JournalEntry[] {
    return this.log.journal(id);
  }

  /**
   * The thread as last saved. When a turn was running as the app quit or crashed, its journal is replayed so the steps it
   * finished are kept, the turn is marked interrupted, and the result is saved in place of the journal.
   */
  load(
    id: string,
    save: (data: ThreadData) => void = data => this.write(id, data),
  ): ThreadData {
    const saved = this.log.read(id);
    const journal = this.log.journal(id);
    // Another running copy of the app is writing this turn right now; show what's saved without closing it.
    if (this.log.writtenElsewhere(id, journal)) return saved;
    const {recovered, ...data} = recoverThread(saved, journal);
    if (recovered) save(data);
    if (journal.length) this.clearJournal(id);

    return data;
  }

  /**
   * Like `load`, but skips reading and unpacking `history` when there's no journal to recover and the log supports
   * reading events alone. Opening a thread to read it only needs events; history loads on demand when a turn starts.
   */
  loadEvents(
    id: string,
    save: (data: ThreadData) => void = data => this.write(id, data),
  ): {events: CoreEvent[]; history: History | null} {
    const journal = this.log.journal(id);

    if (journal.length === 0 || this.log.writtenElsewhere(id, journal)) {
      if (this.log.readEvents)
        return {events: this.log.readEvents(id), history: null};
      const saved = this.log.read(id);

      return {events: saved.events, history: saved.history};
    }

    const data = this.load(id, save);

    return {events: data.events, history: data.history};
  }

  /** The thread's events with a running turn's journal, read only: nothing is recovered or saved. */
  peekEvents(id: string): CoreEvent[] {
    const journal = this.log.journal(id);
    if (journal.length === 0 && this.log.readEvents)
      return this.log.readEvents(id);

    return recoverThread(this.log.read(id), journal).events;
  }

  /** The thread's history as saved, read only; a running turn's journal isn't replayed. */
  peekHistory(id: string): History {
    return this.log.readHistory
      ? this.log.readHistory(id)
      : this.log.read(id).history;
  }

  /** The version of the saved thread, to tell whether another copy of the app saved it. */
  version(id: string): number {
    return this.log.version(id);
  }

  /** The saved thread's size in bytes, 0 if there's none: roughly how much memory it takes loaded. */
  size(id: string): number {
    return this.log.size(id);
  }

  /** The version of the saved thread and its journal together: what peekEvents reads. */
  eventsVersion(id: string): string {
    return this.log.eventsVersion(id);
  }

  /** Saves the whole thread, atomically. */
  write(id: string, data: ThreadData): void {
    this.log.write(id, data);
  }

  /** Saves a running turn's progress, kept before it returns. */
  appendJournal(id: string, entry: JournalEntry): void {
    this.log.appendJournal(id, entry);
  }

  clearJournal(id: string): void {
    this.log.clearJournal(id);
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
    this.log.remove(id);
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
    this.log.remove(id);
  }

  /**
   * Everything stored for a thread, as it stands on disk, for exporting it: the saved file and a running turn's journal
   * as they are (nothing is recovered), and its folders.
   */
  sources(
    id: string,
  ): ThreadDirs & {saved: ThreadData; journal: JournalEntry[]} {
    this.flushAgentSaves(this.agentsDir(id));

    return {
      saved: this.log.read(id),
      journal: this.log.journal(id),
      ...this.dirs(id),
    };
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

  private turnsDir(id: string): string {
    return join(this.dir, `${id}.turns`);
  }

  private agentsDir(id: string): string {
    return join(this.dir, `${id}.agents`);
  }
}
