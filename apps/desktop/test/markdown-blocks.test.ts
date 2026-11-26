import assert from 'node:assert/strict';
import {test} from 'node:test';

import {openableUrl} from '../src/renderer/src/components/file-paths';
import {
  markdownBlocks,
  separateOrderedLists,
} from '../src/renderer/src/components/markdown-blocks';

test('a web address in inline code opens; a local one or mixed text stays code', () => {
  assert.equal(openableUrl('https://api.slack.com/apps'), true);
  assert.equal(openableUrl('http://example.com/a?b=1'), true);
  assert.equal(openableUrl('http://127.0.0.1:33418/oauth/callback'), false);
  assert.equal(openableUrl('http://localhost:33418/oauth/callback'), false);
  assert.equal(openableUrl('http://[::1]:3000/'), false);
  assert.equal(openableUrl('GET https://api.slack.com/apps'), false);
  assert.equal(openableUrl('ftp://example.com'), false);
  assert.equal(openableUrl('src/app.ts'), false);
});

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

test('separates a non-1 ordered list that directly follows a paragraph', () => {
  const text =
    '**Hard to scan**\n5. **First.** Detail.\n6. **Second.** Detail.';

  assert.equal(
    separateOrderedLists(text),
    '**Hard to scan**\n\n5. **First.** Detail.\n6. **Second.** Detail.',
  );

  assert.deepEqual(markdownBlocks(text), [
    '**Hard to scan**\n\n5. **First.** Detail.\n6. **Second.** Detail.',
  ]);
});

test('leaves 1. lists, existing lists, headings, code fences and years alone', () => {
  const cases = [
    '**Breaks the flow**\n1. First\n2. Second',
    '### Heading\n5. Fifth\n6. Sixth',
    '1. First\n2. Second\n3. Third',
    '```\npara\n5. inside fence\n```',
    'In\n2026. That was the year.',
    '- bullet\n5. still inside list',
  ];

  for (const text of cases) {
    assert.equal(separateOrderedLists(text), text);
  }
});
