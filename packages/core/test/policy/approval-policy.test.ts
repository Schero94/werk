import assert from 'node:assert/strict';
import {test} from 'node:test';

import {decideExternal} from '../../src/control/policy/approval-policy.ts';
import {decideExec, decideMcp} from '../../src/index.ts';

test('read-only allows chains of safe commands', () => {
  for (const cmd of [
    'cd src && ls',
    'cd x; ls -la',
    'rg foo | head -20',
    'git log --oneline | wc -l',
  ]) {
    assert.equal(decideExec('read-only', cmd), 'allow', cmd);
  }
});

test("read-only still refuses anything in a chain that isn't safe, and redirects or substitution", () => {
  for (const cmd of [
    'ls && rm x',
    'cat a > b',
    'echo $(whoami)',
    'ls `pwd`',
    'sleep 1 &',
    'find . -delete',
    'find . -exec rm {} \\;',
  ]) {
    assert.equal(decideExec('read-only', cmd), 'deny', cmd);
  }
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
