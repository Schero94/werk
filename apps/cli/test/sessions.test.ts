import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import type {ModelMessage} from 'ai';

import {loadSession, saveSession} from '../src/sessions.ts';

test('saveSession and loadSession round-trip JSONL transcripts with metadata', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-cli-sess-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));

  const meta = {
    id: 'test-session-1',
    cwd: '/tmp/workspace',
    model: 'anthropic/claude-opus-5-5',
    createdAt: 1000,
    updatedAt: 2000,
  };

  const messages: ModelMessage[] = [
    {role: 'user', content: 'Hello'},
    {
      role: 'assistant',
      content: [{type: 'text', text: 'Hi there!'}],
      providerOptions: {rokura: {observed: true}},
    },
  ];

  const filePath = await saveSession(meta, messages, dir);
  const rawLines = readFileSync(filePath, 'utf8').trim().split('\n');

  assert.equal(rawLines.length, 3);

  const loaded = loadSession('test-session-1', dir);

  assert.deepEqual(loaded.meta, meta);
  assert.deepEqual(loaded.messages, messages);
  assert.equal(loaded.path, filePath);
});

test('loadSession throws on missing or corrupt session files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-cli-sess-err-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));

  assert.throws(() => loadSession('nonexistent', dir), /Session not found/);

  const corrupt = join(dir, 'corrupt.jsonl');
  writeFileSync(corrupt, '{not-json}\n');
  assert.throws(() => loadSession('corrupt', dir), /Corrupt session file/);
});
