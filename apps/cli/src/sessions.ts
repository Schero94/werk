import {existsSync, readFileSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, isAbsolute, join} from 'node:path';

import {writeFileAtomic} from '@n8n-loop/core';
import type {ModelMessage} from 'ai';

export interface SessionMeta {
  id: string;
  cwd: string;
  model: string;
  createdAt: number;
  updatedAt: number;
}

export interface LoadedSession {
  meta: SessionMeta;
  messages: ModelMessage[];
  path: string;
}

interface MetaRecord extends SessionMeta {
  type: 'meta';
}

interface MessageRecord {
  type: 'message';
  message: ModelMessage;
}

type SessionRecord = MetaRecord | MessageRecord;

const SAFE_ID = /^[A-Za-z0-9._-]+$/;

/** Default directory for CLI JSONL session transcripts, isolated from desktop Loop's database. */
export function defaultSessionDir(home: string = homedir()): string {
  return join(home, '.n8n-loop', 'cli', 'sessions');
}

/** Resolves a session id or explicit file path to its JSONL transcript path. */
function sessionFilePath(
  idOrPath: string,
  sessionDir: string = defaultSessionDir(),
): string {
  if (
    isAbsolute(idOrPath) ||
    idOrPath.includes('/') ||
    idOrPath.includes('\\') ||
    idOrPath.endsWith('.jsonl')
  ) {
    return idOrPath;
  }

  if (!SAFE_ID.test(idOrPath)) {
    throw new Error(`Invalid session id "${idOrPath}".`);
  }

  return join(sessionDir, `${idOrPath}.jsonl`);
}

/** Loads a saved JSONL session transcript for `--resume`. */
export function loadSession(
  idOrPath: string,
  sessionDir: string = defaultSessionDir(),
): LoadedSession {
  const filePath = sessionFilePath(idOrPath, sessionDir);

  if (!existsSync(filePath)) {
    throw new Error(`Session not found: ${filePath}`);
  }

  const raw = readFileSync(filePath, 'utf8');
  const lines = raw
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  let meta: SessionMeta | undefined;
  const messages: ModelMessage[] = [];

  for (const [index, line] of lines.entries()) {
    let parsed: SessionRecord;

    try {
      parsed = JSON.parse(line) as SessionRecord;
    } catch (error) {
      throw new Error(
        `Corrupt session file ${filePath} at line ${index + 1}: ${String(error)}`,
      );
    }

    if (parsed.type === 'meta') {
      meta = {
        id: parsed.id,
        cwd: parsed.cwd,
        model: parsed.model,
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
      };
    } else if (parsed.type === 'message') {
      messages.push(parsed.message);
    }
  }

  if (!meta) {
    throw new Error(`Session file ${filePath} is missing its meta header.`);
  }

  return {meta, messages, path: filePath};
}

/** Atomically saves a session's metadata and message history as plain JSONL. */
export async function saveSession(
  meta: SessionMeta,
  messages: readonly ModelMessage[],
  sessionDir: string = defaultSessionDir(),
): Promise<string> {
  const filePath = sessionFilePath(meta.id, sessionDir);
  await mkdir(dirname(filePath), {recursive: true});

  const records: SessionRecord[] = [
    {type: 'meta', ...meta},
    ...messages.map((message): MessageRecord => ({
      type: 'message',
      message,
    })),
  ];

  const body = records.map(r => JSON.stringify(r)).join('\n') + '\n';
  await writeFileAtomic(filePath, body);

  return filePath;
}
