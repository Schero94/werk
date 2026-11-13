import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {LocalSandbox} from '@n8n-loop/sandbox';

import {builtinTools} from '../../src/control/capabilities/tools/registry.ts';
import {
  isToolOutput,
  spillLargeOutput,
} from '../../src/execution/tool-output.ts';

test("a command's long output is saved whole, beyond what the sandbox keeps, and the model sees its start and end", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-ws-'));
  const sandbox = new LocalSandbox({
    root: dir,
    isolation: 'none',
    maxOutputBytes: 10_000,
  });

  const ctx = {
    sandbox,
    policy: 'yolo' as const,
    signal: AbortSignal.timeout(20_000),
    onOutput: () => {},
    callId: 'cmd',
  };

  const script = "for (let i = 0; i < 20000; i++) console.log('line ' + i)";
  const result = await builtinTools.run_command!.run(
    {command: `node -e "${script}"`},
    ctx,
  );

  assert.ok(result.ok);
  assert.match(result.output, /^line 0\n/);
  assert.match(result.output, /line 19999\n+\[exit code 0\]$/);
  assert.match(result.output, /characters omitted/);
  const file = /saved at (\S+?): page/.exec(result.output)?.[1];
  assert.ok(file);
  const saved = readFileSync(file, 'utf8').split('\n');
  assert.equal(saved.length, 20_001);
  assert.equal(saved[12_345], 'line 12345');
});

test('small outputs pass through whole', async () => {
  assert.equal(await spillLargeOutput('short'), 'short');
});

test('a large output is saved pretty-printed, and the model gets its start and where the rest is', async () => {
  const rows = Array.from({length: 2_000}, (_, i) => ({
    id: i,
    name: `row ${i}`,
    note: 'x'.repeat(20),
  }));

  const raw = JSON.stringify(rows);
  const output = await spillLargeOutput(raw, 'call/1');
  const file = /saved at (\S+?): page/.exec(output)?.[1];
  assert.ok(file, output.slice(-400));
  assert.ok(output.length < raw.length);
  assert.equal(path.basename(file), 'call_1.txt');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), rows);
  assert.ok(readFileSync(file, 'utf8').split('\n').length > 2_000);
  assert.ok(await isToolOutput(file));

  // read_file pages through it even though it's outside the workspace; other outside files stay off limits.
  const sandbox = new LocalSandbox({
    root: mkdtempSync(path.join(tmpdir(), 'rokura-ws-')),
    isolation: 'none',
  });

  const ctx = {
    sandbox,
    policy: 'ask' as const,
    signal: AbortSignal.timeout(5_000),
    onOutput: () => {},
  };

  const read = await builtinTools.read_file!.run(
    {path: file, offset: 3, limit: 2},
    ctx,
  );

  assert.match(read.output, /^\s+3\|\s+"id": 0,/);

  const other = path.join(
    mkdtempSync(path.join(tmpdir(), 'rokura-other-')),
    'secret.txt',
  );

  writeFileSync(other, 'no');
  assert.equal(await isToolOutput(other), false);
  await assert.rejects(
    builtinTools.read_file!.run({path: other}, ctx),
    /outside the workspace/,
  );
});
