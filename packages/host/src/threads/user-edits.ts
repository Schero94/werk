import type {ExtraTools} from '@n8n-loop/core';

/** Past this many files the list stops growing; the oldest drop off. */
const MAX_FILES = 50;

/**
 * Files the user saved in a file tab, by thread, so the thread's agent knows its picture of them is out of date. Kept
 * in memory: after a restart the agent reads files afresh anyway.
 */
export class UserEdits {
  private readonly byThread = new Map<string, string[]>();

  /** Notes that the user saved a file, given as the agent would name it (its path in the workspace). */
  add(threadId: string, path: string): void {
    const list = (this.byThread.get(threadId) ?? []).filter(p => p !== path);
    list.push(path);
    this.byThread.set(threadId, list.slice(-MAX_FILES));
  }

  list(threadId: string): readonly string[] {
    return this.byThread.get(threadId) ?? [];
  }

  /** A context section that tells the thread's agent, given again in a reminder whenever the list grows. No tools. */
  guidance(threadId: string): ExtraTools {
    return {
      tools: {},
      sections: [
        {
          slot: 'app',
          title: 'Files the user edited',
          refreshContext: async () => {
            const files = this.list(threadId);
            if (!files.length) return '';

            return [
              "The user changed these files themselves, in the app's editor, during this thread. Read a file again before you change it and keep their edits: never write it back from an earlier read.",
              ...files.map(f => `- ${f}`),
            ].join('\n');
          },
        },
      ],
    };
  }
}
