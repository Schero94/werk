import assert from 'node:assert/strict';
import {test} from 'node:test';

import {looksLikeAppUi, PAGE_CHECK_SCRIPT} from '../src/canvas/canvas-check';

test('an app mockup reads as UI', () => {
  const html = `<h1>Settings</h1><aside class="sidebar"><nav>
    <button class="btn">General</button><button class="btn">Models</button></nav></aside>
    <main><header class="toolbar">x</header><input class="input"><select></select>
    <button>Save</button></main>`;

  assert.equal(looksLikeAppUi(html), true);
});

test('a diagram with a few buttons is still a canvas', () => {
  const html = `<h1>Flow</h1><p class="lead">x</p><div id="d"></div>
    <button>a</button><button>b</button><button>c</button><nav></nav><aside></aside><header></header><input>
    <script>canvas.diagram("#d", {nodes: []})</script>`;

  assert.equal(looksLikeAppUi(html), false);
});

test('a plain explanation is not UI', () => {
  assert.equal(
    looksLikeAppUi('<h1>Why</h1><p class="lead">Because.</p><p>More.</p>'),
    false,
  );
});

test('PAGE_CHECK_SCRIPT flags bundled data-theme CSS when no element sets data-theme', async () => {
  const runCheck = async (hasThemeAttr: boolean) => {
    const fn = new Function(
      'document',
      'window',
      'performance',
      'MutationObserver',
      'innerWidth',
      'getComputedStyle',
      'HTMLElement',
      `return ${PAGE_CHECK_SCRIPT};`,
    );

    const fakeEl = {
      tagName: 'DIV',
      childElementCount: 0,
      textContent: 'Hello',
      getBoundingClientRect: () => ({width: 100, height: 20}),
    };

    class FakeMutationObserver {
      observe() {}
      disconnect() {}
    }

    const doc = {
      readyState: 'complete',
      body: {innerText: 'Hello'},
      documentElement: {
        scrollWidth: 800,
        hasAttribute: (name: string) => name === 'data-theme' && hasThemeAttr,
      },
      styleSheets: [
        {
          cssRules: [
            {selectorText: ':root[data-theme="n8n"]'},
            {selectorText: '.bg-canvas'},
          ],
        },
      ],
      querySelectorAll: () => [fakeEl],
      querySelector: (sel: string) =>
        sel === '[data-theme]' && hasThemeAttr ? fakeEl : null,
    };

    return fn(
      doc,
      {__pageReport: {errors: [], failed: [], blocked: []}},
      {getEntriesByType: () => []},
      FakeMutationObserver,
      1280,
      () => ({visibility: 'visible'}),
      Object,
    );
  };

  const broken = await runCheck(false);
  assert.equal(
    broken.issues.some((i: string) => i.includes('data-theme: n8n')),
    true,
  );

  const fixed = await runCheck(true);
  assert.deepEqual(fixed.issues, []);
});
