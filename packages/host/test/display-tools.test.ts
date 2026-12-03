import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {LocalSandbox} from '@n8n-loop/sandbox';

import {ThemeChoices} from '../src/canvas/canvas-theme.ts';
import {codeGuideTools} from '../src/canvas/code-guide.ts';
import {pageTools} from '../src/canvas/page.ts';
import {viewTools} from '../src/canvas/view-tools.ts';
import {displayTools} from '../src/composition/tools.ts';

function makeDisplay(directView: boolean) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-display-'));

  return displayTools({
    guide: codeGuideTools({threadDir: dir, deferred: true}),
    view: viewTools({deferred: !directView}),
    page: pageTools({
      threadId: 't1',
      threadDir: dir,
      sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
      projectKey: 'p1',
      choices: new ThemeChoices(path.join(dir, 'themes.json')),
      deferred: true,
    }),
    directView,
  });
}

test('non-bot threads defer show_code_guide, show_view and show_page into the display namespace', () => {
  const provider = makeDisplay(false);

  assert.deepEqual(Object.keys(provider.tools), []);
  assert.equal(provider.deferred?.length, 1);
  assert.equal(provider.deferred?.[0]?.name, 'display');
  assert.deepEqual(Object.keys(provider.deferred?.[0]?.tools ?? {}).sort(), [
    'show_code_guide',
    'show_page',
    'show_view',
  ]);

  // show_view keeps loop://thread/<id> guidance in its description, and system sections mention display.
  assert.match(
    provider.deferred?.[0]?.tools.show_view?.spec.description ?? '',
    /loop:\/\/thread\/<id>/,
  );

  const viewsSection = provider.sections?.find(s => s.title === 'Views');
  assert.match(viewsSection?.body ?? '', /display namespace/);
});

test('bot threads keep show_view direct while deferring show_code_guide and show_page in display', () => {
  const provider = makeDisplay(true);

  assert.deepEqual(Object.keys(provider.tools), ['show_view']);
  assert.match(
    provider.tools.show_view?.spec.description ?? '',
    /loop:\/\/thread\/<id>/,
  );

  assert.equal(provider.deferred?.length, 1);
  assert.equal(provider.deferred?.[0]?.name, 'display');
  assert.deepEqual(Object.keys(provider.deferred?.[0]?.tools ?? {}).sort(), [
    'show_code_guide',
    'show_page',
  ]);

  const viewsSection = provider.sections?.find(s => s.title === 'Views');
  assert.doesNotMatch(viewsSection?.body ?? '', /display namespace/);
});

test('show_page attaches inspector screenshots to ToolResult.images for dir previews', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-page-shot-'));
  const pageDir = path.join(dir, '.n8n-loop', 'pages', 't1', 'demo');
  const fs = await import('node:fs');
  fs.mkdirSync(pageDir, {recursive: true});
  fs.writeFileSync(
    path.join(pageDir, 'index.html'),
    '<!doctype html><html><body><h1>Demo</h1></body></html>',
  );

  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  let capturedOpt: boolean | undefined;

  const provider = pageTools({
    threadId: 't1',
    threadDir: path.join(dir, 'thread'),
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    projectKey: 'p1',
    choices: new ThemeChoices(path.join(dir, 'themes.json')),
    inspect: async opts => {
      capturedOpt = opts.capture;

      return {
        errors: [],
        issues: [],
        text: 'Demo',
        screenshot: fakePng,
      };
    },
  });

  const tool = provider.tools.show_page!;
  const result = await tool.run(
    {title: 'Demo', dir: '.n8n-loop/pages/t1/demo'},
    {
      callId: 'call-1',
      sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
      signal: new AbortController().signal,
    } as never,
  );

  assert.equal(result.ok, true);
  assert.equal(capturedOpt, true);
  assert.equal(result.images?.length, 1);
  assert.equal(result.images?.[0]?.mediaType, 'image/png');
  assert.deepEqual(result.images?.[0]?.data, fakePng);
  assert.match(result.output, /Inspect the attached screenshot/);
});
