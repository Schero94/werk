import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

import type {MemoryCall, MemoryModel} from '@n8n-loop/core';

import {
  appendLineDurable,
  readLines,
  writeFileAtomic,
} from '../stores/durable-file';

/** How many calls the log keeps: about a month at today's rate. It's cut back to this once it holds twice as many. */
const KEEP_CALLS = 5000;

/**
 * Every model call memory makes (Observer, Reflector, review, classifier, tidying), one line each in
 * `memory/calls.jsonl`: what for, on which model, how long, its tokens, and why it failed. What memory costs and how it
 * fails can then be read off the file, and `memory:replay` sums it.
 */
export class MemoryCallLog {
  private readonly file: string;
  private lines: number;

  constructor(dataDir: string) {
    const dir = join(dataDir, 'memory');
    mkdirSync(dir, {recursive: true});
    this.file = join(dir, 'calls.jsonl');
    this.lines = this.compact();
  }

  record(call: MemoryCall): void {
    try {
      appendLineDurable(this.file, JSON.stringify(call));
      if (++this.lines > KEEP_CALLS * 2) this.lines = this.compact();
    } catch (error) {
      console.warn('[memory] could not record a model call:', error);
    }
  }

  /** The model, recording its calls here, after any recorder it already had. */
  tracking(model: MemoryModel): MemoryModel {
    const before = model.onCall;

    return {
      ...model,
      onCall: call => {
        before?.(call);
        this.record(call);
      },
    };
  }

  calls(): MemoryCall[] {
    return readLines<MemoryCall>(this.file);
  }

  private compact(): number {
    const lines = readLines<MemoryCall>(this.file);
    if (lines.length <= KEEP_CALLS * 2) return lines.length;
    const kept = lines.slice(-KEEP_CALLS);
    writeFileAtomic(
      this.file,
      kept.map(l => JSON.stringify(l)).join('\n') + '\n',
    );

    return kept.length;
  }
}
