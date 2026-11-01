import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {PermissionRule} from '@rokura/protocol';

import {checkRules, suggestRules} from '../../src/index.ts';

const exec = (command: string) => ({kind: 'exec' as const, command});
const allowExec = (command: string): PermissionRule => ({
  decision: 'allow',
  match: {kind: 'exec', command},
});

test('an exec prefix rule matches the command with anything after, and nothing else', () => {
  const rules = [allowExec('pnpm test *')];
  assert.equal(checkRules(rules, exec('pnpm test')), 'allow');
  assert.equal(checkRules(rules, exec('pnpm test --watch')), 'allow');
  assert.equal(checkRules(rules, exec('pnpm testx')), null);
  assert.equal(checkRules(rules, exec('pnpm build')), null);
});

test('an allow rule only covers a chain when every part is allowed or safe', () => {
  const rules = [allowExec('pnpm test *')];
  assert.equal(checkRules(rules, exec('cd x && pnpm test')), 'allow');
  assert.equal(checkRules(rules, exec('pnpm test && rm -rf /')), null);
});

test('deny wins over allow, anywhere in a chain', () => {
  const rules: PermissionRule[] = [
    allowExec('git *'),
    {decision: 'deny', match: {kind: 'exec', command: 'git push *'}},
  ];

  assert.equal(checkRules(rules, exec('git commit -m x')), 'allow');
  assert.equal(checkRules(rules, exec('ls && git push origin')), 'deny');
});

test('write rules match paths by glob', () => {
  const rules: PermissionRule[] = [
    {decision: 'allow', match: {kind: 'write', path: 'docs/**'}},
  ];

  const write = (path: string) => ({kind: 'write' as const, path, preview: ''});
  assert.equal(checkRules(rules, write('docs/a/b.md')), 'allow');
  assert.equal(checkRules(rules, write('src/a.ts')), null);
});

test('suggestions: a prefix for ordinary commands, the exact text for dangerous ones', () => {
  assert.deepEqual(suggestRules(exec('pnpm test --watch')), [
    allowExec('pnpm test *'),
  ]);

  const [rule] = suggestRules(exec('git push origin main'));
  assert.equal(
    rule?.match.kind === 'exec' && rule.match.command,
    'git push origin main',
  );
});
