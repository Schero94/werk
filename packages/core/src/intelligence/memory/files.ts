import {createHash} from 'node:crypto';

import type {ModelMessage} from 'ai';

import type {WorkspaceView} from '../../execution/sandbox.ts';
import {PART, ROLE} from '../../shared/constants.ts';
import type {ToolSpec} from '../tool-view.ts';

/** Most files an observation tracks, the most recently used. */
const MAX_FILES = 40;

/**
 * The workspace files the agent read or changed in `messages`, most recently used last: whatever each call's tool says
 * it touches (`Tool.files`). `toolFor` finds a tool by the name the model called it by.
 */
export function touchedFiles(
  messages: readonly ModelMessage[],
  toolFor: (name: string) => ToolSpec | undefined,
): string[] {
  const seen = new Set<string>();

  for (const m of messages) {
    if (m.role !== ROLE.assistant || typeof m.content === 'string') continue;

    for (const part of m.content) {
      if (part.type !== PART.toolCall) continue;
      const tool = toolFor(part.toolName);
      if (!tool?.files) continue;
      const parsed = tool.parse(part.input);
      if (!parsed.ok) continue;

      for (const path of tool.files(parsed.input)) {
        // Re-adding moves it to the end, so the most recently used are kept.
        seen.delete(path);
        seen.add(path);
      }
    }
  }

  return [...seen].slice(-MAX_FILES);
}

/** A hash of each file's content, or "missing" for those that can't be read. */
export async function hashFiles(
  sandbox: WorkspaceView,
  paths: readonly string[],
): Promise<Record<string, string>> {
  const hashed = await Promise.all(
    paths.map(
      async path =>
        [
          path,
          await sandbox.readFile(path).then(hash, () => 'missing'),
        ] as const,
    ),
  );

  return Object.fromEntries(hashed);
}

/** The files among `files` whose content isn't what it was when hashed. */
export async function changedFiles(
  sandbox: WorkspaceView,
  files: Record<string, string>,
): Promise<string[]> {
  const now = await hashFiles(sandbox, Object.keys(files));

  return Object.keys(files).filter(path => now[path] !== files[path]);
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}
