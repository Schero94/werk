import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  chunkTelegramHtml,
  markdownToTelegramHtml,
  telegramHtmlToText,
} from '../src/bots/telegram-format.ts';

test('inline code survives links, discarded relative URLs and underline', () => {
  assert.equal(
    markdownToTelegramHtml(
      '[`src/foo.ts`](src/foo.ts) <u>`**x**` [**see** `a<b`](https://x)</u>',
    ),
    '<code>src/foo.ts</code> <u><code>**x**</code> <a href="https://x"><b>see</b> <code>a&lt;b</code></a></u>',
  );
});

test('literal placeholder tokens cannot expand or reference themselves', () => {
  const literal = '\uE000TGPH0\uE001\uE000TGPH0:0\uE001';
  assert.equal(
    markdownToTelegramHtml(`${literal} <u>[\`${literal}\`](x)</u>`),
    `${literal} <u><code>${literal}</code></u>`,
  );
});

test('preformatted chunks break at newlines without losing indentation', () => {
  const lines = ['x:', '    one two  ', '    three four', '\tend'];
  const html = markdownToTelegramHtml('```yaml\n' + lines.join('\n') + '\n```');
  const limit = '<pre><code class="language-yaml"></code></pre>'.length + 15;
  const chunks = chunkTelegramHtml(html, limit);
  assert.ok(chunks.every(chunk => chunk.length <= limit));
  assert.deepEqual(chunks.map(telegramHtmlToText), [
    'x:\n',
    '    one two  \n',
    '    three four\n',
    '\tend',
  ]);
});

test('hard splits preserve spaces even on oversized code lines', () => {
  const code = 'a   b    '.repeat(20);
  const chunks = chunkTelegramHtml(`<pre>${code}</pre>`, 21);
  assert.ok(chunks.every(chunk => chunk.length <= 21));
  assert.equal(chunks.map(telegramHtmlToText).join(''), code);
});

test('plain fallback preserves code, decodes once and retains link targets', () => {
  const html = markdownToTelegramHtml(
    '`<b>&lt;</b>` [**doc**](https://x/?a=1&b="2") [https://x](https://x)',
  );

  assert.equal(
    telegramHtmlToText(html),
    '<b>&lt;</b> doc (https://x/?a=1&b="2") https://x',
  );
});
