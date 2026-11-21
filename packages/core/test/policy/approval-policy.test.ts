import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  decideExternal,
  execRefusal,
} from '../../src/control/policy/approval-policy.ts';
import {decideExec, decideMcp} from '../../src/index.ts';

test('read-only allows chains of safe commands', () => {
  for (const cmd of [
    'cd src && ls',
    'cd x; ls -la',
    'rg foo | head -20',
    'git log --oneline | wc -l',
    'cd a && ls && ls b c 2>/dev/null; wc -l x/*.ts 2>/dev/null | tail -40',
    'rg foo 2>&1 | head',
    'ls missing >/dev/null 2>&1',
    'cat a &> /dev/null',
  ]) {
    assert.equal(decideExec('read-only', cmd), 'allow', cmd);
  }
});

test("read-only still refuses anything in a chain that isn't safe, and redirects or substitution", () => {
  for (const cmd of [
    'ls && rm x',
    'cat a > b',
    'cat a 2>/dev/nullx',
    'cat a > /dev/null/x',
    'cat a 2>/dev/null > b',
    'ls 2>&1 &',
    'echo $(whoami)',
    'ls `pwd`',
    'sleep 1 &',
    'find . -delete',
    'find . -exec rm {} \\;',
  ]) {
    assert.equal(decideExec('read-only', cmd), 'deny', cmd);
  }
});

test('a read-only refusal says what to change', () => {
  assert.match(execRefusal('cat a > b'), /redirects/);
  assert.match(execRefusal('ls && npm install'), /`npm install`/);
  assert.doesNotMatch(execRefusal('ls && npm install'), /`ls`/);
});

test("an MCP server's read-only hint isn't trusted alone under the read-only policy", () => {
  assert.equal(decideMcp('read-only', true), 'ask');
  assert.equal(decideMcp('read-only', false), 'deny');
  assert.equal(decideMcp('ask', true), 'allow');
  assert.equal(decideMcp('ask', false), 'ask');
});

test('a read-only subagent asks about reads only when its parent would', () => {
  assert.equal(decideMcp('read-only', true, 'ask'), 'allow');
  assert.equal(decideMcp('read-only', true, 'read-only'), 'ask');
  assert.equal(decideMcp('read-only', false, 'yolo'), 'deny');
  assert.equal(decideExternal('read-only', 'yolo'), 'allow');
  assert.equal(decideExternal('read-only', 'auto'), 'ask');
  assert.equal(decideExternal('read-only'), 'ask');
});
