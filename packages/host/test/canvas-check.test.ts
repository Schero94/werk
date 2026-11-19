import assert from 'node:assert/strict';
import {test} from 'node:test';

import {looksLikeAppUi} from '../src/canvas/canvas-check';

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
