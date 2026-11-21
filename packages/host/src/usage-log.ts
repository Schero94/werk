import type {StepUsage} from '@n8n-loop/protocol';
import type {UsageEntry, UsageSource} from '@n8n-loop/protocol/host-api/types';

import {writeFileAtomic} from './stores/durable-file';
import {readJsonFile} from './stores/json-file';
import {addUsage, dayKey, emptyUsage} from './usage';

/** Days of usage kept, as for dreaming. */
const KEEP_DAYS = 400;

/** One model call, or a deleted thread's calls of one kind on one day. */
export interface LoggedCall {
  threadId: string;
  projectId: string;
  source: UsageSource;
  /** The model's id, to price it; the thread's model when absent. */
  model?: string;
  usage: StepUsage;
  /** When it ran; now when absent. */
  day?: string;
  calls?: number;
  approximate?: boolean;
}

/**
 * What model calls outside a thread's own log cost, summed per day: titles, review guides and questions, memory
 * watch's suggestions, and reviewer threads that a new review deleted. Thread logs hold the rest, so this stays small.
 * Read and written whole on each call, so another running copy of the app sharing the data folder keeps its calls too.
 */
export class UsageLog {
  constructor(private readonly file: string) {}

  entries(): UsageEntry[] {
    const data = readJsonFile<{entries?: UsageEntry[]} | null>(this.file, null);

    return data?.entries ?? [];
  }

  add(...calls: LoggedCall[]): void {
    if (calls.length === 0) return;

    try {
      const entries = this.entries();

      for (const c of calls) {
        const day = c.day ?? dayKey(Date.now());
        let entry = entries.find(
          e =>
            e.day === day &&
            e.threadId === c.threadId &&
            e.source === c.source &&
            e.model === c.model,
        );

        if (!entry) {
          entry = {
            day,
            threadId: c.threadId,
            projectId: c.projectId,
            usage: emptyUsage(),
            calls: 0,
            source: c.source,
            approximate: false,
            ...(c.model && {model: c.model}),
          };

          entries.push(entry);
        }

        addUsage(entry.usage, c.usage);
        entry.calls += c.calls ?? 1;
        entry.approximate ||= !!c.approximate;
      }

      const oldest = dayKey(Date.now() - KEEP_DAYS * 24 * 60 * 60_000);
      writeFileAtomic(
        this.file,
        JSON.stringify({entries: entries.filter(e => e.day >= oldest)}),
      );
    } catch (err) {
      // Losing a call's cost never breaks the call.
      console.warn("Couldn't record a model call's usage:", err);
    }
  }
}
