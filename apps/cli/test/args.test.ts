import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {test} from 'node:test';

import {DEFAULT_MAX_STEPS, DEFAULT_MODEL, parseCliArgs} from '../src/args.ts';

test('parseCliArgs applies headless defaults', () => {
  const opts = parseCliArgs(['-p', 'hello world'], {}, '/tmp/work');

  assert.equal(opts.help, false);
  assert.equal(opts.prompt, 'hello world');
  assert.equal(opts.cwd, resolve('/tmp/work'));
  assert.equal(opts.model, DEFAULT_MODEL);
  assert.equal(opts.effort, undefined);
  assert.equal(opts.memory, true);
  assert.equal(opts.scriptMode, true);
  assert.equal(opts.subagents, true);
  assert.equal(opts.policy, 'yolo');
  assert.equal(opts.maxSteps, DEFAULT_MAX_STEPS);
  assert.equal(opts.output, 'text');
  assert.equal(opts.sessionPersistence, true);
});

test('parseCliArgs parses all flags and negative booleans', () => {
  const opts = parseCliArgs(
    [
      '--prompt',
      'fix bug',
      '--cwd',
      'sub/dir',
      '--model',
      'vertex/claude-opus-5-5',
      '--effort',
      'max',
      '--memory-model',
      'vertex/claude-sonnet-5-5',
      '--no-memory',
      '--no-script-mode',
      '--no-subagents',
      '--policy',
      'read-only',
      '--max-steps',
      '42',
      '--output',
      'stream-json',
      '--base-url',
      'http://host.docker.internal:8080',
      '--resume',
      'sess-123',
      '--no-session-persistence',
    ],
    {},
    '/tmp/work',
  );

  assert.equal(opts.prompt, 'fix bug');
  assert.equal(opts.cwd, resolve('/tmp/work/sub/dir'));
  assert.equal(opts.model, 'vertex/claude-opus-5-5');
  assert.equal(opts.effort, 'max');
  assert.equal(opts.memoryModel, 'vertex/claude-sonnet-5-5');
  assert.equal(opts.memory, false);
  assert.equal(opts.scriptMode, false);
  assert.equal(opts.subagents, false);
  assert.equal(opts.policy, 'read-only');
  assert.equal(opts.maxSteps, 42);
  assert.equal(opts.output, 'stream-json');
  assert.equal(opts.baseUrl, 'http://host.docker.internal:8080');
  assert.equal(opts.resume, 'sess-123');
  assert.equal(opts.sessionPersistence, false);
});

test('parseCliArgs rejects invalid flag values', () => {
  assert.throws(
    () => parseCliArgs(['-p', 'hi', '--policy', 'invalid']),
    /Invalid --policy/,
  );

  assert.throws(
    () => parseCliArgs(['-p', 'hi', '--output', 'xml']),
    /Invalid --output/,
  );

  assert.throws(
    () => parseCliArgs(['-p', 'hi', '--effort', 'ultra']),
    /Invalid --effort/,
  );

  assert.throws(
    () => parseCliArgs(['-p', 'hi', '--max-steps', '0']),
    /Invalid --max-steps/,
  );
});
