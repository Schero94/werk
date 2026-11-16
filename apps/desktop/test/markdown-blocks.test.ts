import assert from 'node:assert/strict';
import {test} from 'node:test';

import {markdownBlocks} from '../src/renderer/src/components/markdown-blocks';

test('splits paragraphs at blank lines', () => {
  assert.deepEqual(markdownBlocks('one\ntwo\n\nthree'), [
    'one\ntwo\n',
    'three',
  ]);
});

test('keeps blank lines inside a code fence', () => {
  const fenced = '```ts\na\n\nb\n```';
  assert.deepEqual(markdownBlocks(`intro\n\n${fenced}\n\nafter`), [
    'intro\n',
    `${fenced}\n`,
    'after',
  ]);
});

test('an unclosed fence takes the rest, as while streaming', () => {
  assert.deepEqual(markdownBlocks('intro\n\n```\na\n\nb'), [
    'intro\n',
    '```\na\n\nb',
  ]);
});

test('loose lists and indented continuations stay one block', () => {
  const list = '1. a\n\n2. b\n\n   more of b\n\n- c';
  assert.deepEqual(markdownBlocks(list), [list]);
});

test('reference definitions keep the text whole', () => {
  const text = 'see [x]\n\nmore\n\n[x]: https://example.com';
  assert.deepEqual(markdownBlocks(text), [text]);
});

test('joining the blocks gives back the text', () => {
  const text =
    '# H\n\npara\n\n```\ncode\n\n```\n\n> quote\n\n| a |\n|---|\n\nend\n';

  assert.equal(markdownBlocks(text).join('\n'), text);
});
