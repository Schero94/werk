import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {mock, test} from 'node:test';

import type {CoreEvent} from '@rokura/protocol';
import {
  previewKey,
  previewPages,
  previewThumbUrl,
  previewUrl,
  SHOW_PREVIEW,
} from '@rokura/protocol/host-api/preview';

// The protocol handler is captured, so the tests can ask it for files the way a preview frame would.
let handler: ((req: Request) => Promise<Response>) | undefined;
mock.module('electron', {
  namedExports: {
    protocol: {
      registerSchemesAsPrivileged: () => {},
      handle: (_scheme: string, fn: (req: Request) => Promise<Response>) => {
        handler = fn;
      },
    },
  },
});

// Loaded after the mock, so they get it.
const load = async () => ({
  ...(await import('../src/main/preview.ts')),
  ...(await import('../src/main/preview-scheme.ts')),
  ...(await import('../src/main/preview-files.ts')),
  ...(await import('../src/renderer/src/features/transcript/group-items.ts')),
  ...(await import('../src/renderer/src/features/transcript/transcript-reducer.ts')),
});

const THREAD = '0d84a5f2-10b6-4e73-8e31-2cc8aeb30bad';

async function setup() {
  const {previewTools, threadPreviewRoot} = await load();
  const base = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'rokura-preview-')),
  );

  const project = path.join(base, 'project');
  const data = path.join(base, 'data');
  mkdirSync(project, {recursive: true});
  const mounts = [{name: 'project', path: project}];
  const sandbox = {mounts, resolve: (p: string) => path.resolve(project, p)};
  const {tools} = previewTools({
    threadId: THREAD,
    threadDir: path.join(data, THREAD),
    mounts,
  });

  const tool = tools[SHOW_PREVIEW]!;

  const run = (input: unknown, callId = 'toolu_01AbC') => {
    const parsed = tool.spec.parse(input);
    if (!parsed.ok) throw new Error(parsed.error);

    return tool.run(parsed.input, {sandbox, callId} as never);
  };

  const build = (name: string, files: Record<string, string>) => {
    const dir = path.join(threadPreviewRoot(project, THREAD), name);

    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
      writeFileSync(path.join(dir, file), text);
    }

    return path.relative(project, dir);
  };

  return {project, data, run, build};
}

test('preview keys are stable lowercase hex, so they survive as hosts', () => {
  assert.equal(previewKey('toolu_01AbC'), previewKey('toolu_01AbC'));
  assert.notEqual(previewKey('toolu_01AbC'), previewKey('toolu_01abc'));
  assert.match(previewKey('call_XyZ'), /^[0-9a-f]{16}$/);
  assert.equal(
    previewUrl(THREAD.toUpperCase(), 'c1', './sub dir/a.html'),
    `rokura-preview://${THREAD}.${previewKey('c1')}/sub%20dir/a.html`,
  );
});

test('previewPages falls back to index.html under the title', () => {
  assert.deepEqual(previewPages({title: 'Sidebar'}), {
    title: 'Sidebar',
    group: 'Sidebar',
    pages: [{file: 'index.html', label: 'Sidebar'}],
  });

  assert.deepEqual(
    previewPages({
      title: 'X',
      pages: [{file: 'a.html', label: 'A', width: 264}, {nope: 1}],
    }).pages,
    [{file: 'a.html', label: 'A', width: 264}],
  );
});

test('previewPages groups iterations by their group, or else their title', () => {
  assert.equal(
    previewPages({title: 'Sidebar v2', group: ' sidebar '}).group,
    'sidebar',
  );

  assert.equal(previewPages({title: 'Sidebar', group: '  '}).group, 'Sidebar');
});

test('loading the tool keeps the previews folder out of git', async () => {
  const {project} = await setup();
  assert.equal(
    readFileSync(path.join(project, '.rokura/previews/.gitignore'), 'utf8')
      .split('\n')
      .at(-2),
    '*',
  );
});

test("a preview is copied to the thread's data and served from its own host", async () => {
  const {data, run, build} = await setup();
  const {handlePreviews} = await load();
  handlePreviews(id => path.join(data, id));
  const dir = build('sidebar', {
    'now.html':
      '<!doctype html><html><head><title>Now</title></head><body></body></html>',
    'b.html': '<p>B</p>',
    'assets/app.js': 'console.log(1)',
  });

  const result = await run({
    title: 'Sidebar',
    dir,
    pages: [
      {file: 'now.html', label: 'Now'},
      {file: 'b.html', label: 'B'},
    ],
  });

  assert.equal(result.ok, true, result.output);
  assert.match(result.output, /2 versions side by side: Now, B/);

  const get = (url: string) => handler!(new Request(url));
  const page = await get(previewUrl(THREAD, 'toolu_01AbC', 'now.html'));
  assert.equal(page.status, 200);
  const html = await page.text();
  // The reporter goes first in the head, before the page's own scripts.
  assert.match(html, /^<!doctype html><html><head><script>\(\(\) => \{/);
  assert.match(
    page.headers.get('content-security-policy') ?? '',
    /^default-src rokura-preview: data: blob:/,
  );

  // Root-relative paths resolve inside the preview.
  const host = `rokura-preview://${THREAD}.${previewKey('toolu_01AbC')}`;
  const js = await get(`${host}/assets/app.js`);
  assert.equal(
    js.headers.get('content-type'),
    'text/javascript; charset=utf-8',
  );

  assert.equal(await js.text(), 'console.log(1)');

  assert.equal((await get(`${host}/%2e%2e/%2e%2e/${THREAD}.json`)).status, 404);
  assert.equal(
    (await get(`rokura-preview://not-a-thread.${previewKey('x')}/now.html`))
      .status,
    404,
  );

  // A thumbnail already made is served from beside the snapshot, without capturing the page again.
  const thumbs = path.join(
    data,
    THREAD,
    'previews',
    `${previewKey('toolu_01AbC')}.thumbs`,
  );

  mkdirSync(thumbs, {recursive: true});
  writeFileSync(path.join(thumbs, 'now.html.1280.png'), 'png');
  const thumb = await get(
    previewThumbUrl(THREAD, 'toolu_01AbC', {file: 'now.html', label: 'Now'}),
  );

  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get('content-type'), 'image/png');
  assert.equal(await thumb.text(), 'png');
  // Only the preview's own pages have thumbnails.
  assert.equal((await get(`${host}/__thumb__/assets/app.js`)).status, 404);
  assert.equal((await get(`${host}/__thumb__/missing.html`)).status, 404);
  assert.equal(
    (await get(`${host}/__thumb__/%2e%2e/%2e%2e/${THREAD}.html`)).status,
    404,
  );
});

test("previews only come from the thread's own folder", async () => {
  const {project, run, build} = await setup();
  mkdirSync(path.join(project, 'dist'), {recursive: true});
  writeFileSync(path.join(project, 'dist/index.html'), '<p>app</p>');
  const outside = await run({title: 'App', dir: 'dist'});
  assert.equal(outside.ok, false);
  assert.match(
    outside.output,
    /this thread's preview folder, \.rokura\/previews\/0d84a5f2/,
  );

  const other = path.join(
    project,
    '.rokura/previews/11111111-1111-1111-1111-111111111111/x',
  );

  mkdirSync(other, {recursive: true});
  writeFileSync(path.join(other, 'index.html'), '<p>x</p>');
  assert.equal(
    (await run({title: 'X', dir: path.relative(project, other)})).ok,
    false,
  );

  const dir = build('one', {'index.html': '<p>1</p>'});
  assert.match(
    (
      await run({
        title: 'One',
        dir,
        pages: [{file: '../one/../../x.html', label: 'X'}],
      })
    ).output,
    /isn't an HTML file/,
  );

  assert.match(
    (
      await run({
        title: 'One',
        dir,
        pages: [{file: 'missing.html', label: 'M'}],
      })
    ).output,
    /isn't an HTML file/,
  );

  assert.equal((await run({title: 'One', dir})).ok, true);
});

test('snapshots skip symlinks and refuse folders over the limits', async () => {
  const {snapshotFolder} = await load();
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'rokura-snap-')));
  const src = path.join(base, 'src');
  mkdirSync(src);
  writeFileSync(path.join(src, 'index.html'), 'x'.repeat(10));
  writeFileSync(path.join(base, 'secret.txt'), 'secret');
  symlinkSync(path.join(base, 'secret.txt'), path.join(src, 'link.txt'));
  assert.equal(await snapshotFolder(src, path.join(base, 'dest')), 1);
  assert.equal(existsSync(path.join(base, 'dest/link.txt')), false);
  await assert.rejects(
    snapshotFolder(src, path.join(base, 'd2'), {maxBytes: 5, maxFiles: 10}),
    /over the/,
  );

  await assert.rejects(
    snapshotFolder(src, path.join(base, 'd3'), {maxBytes: 100, maxFiles: 0}),
    /more than 0 files/,
  );
});

test('injectScript puts the script at the start of the head, or of the page', async () => {
  const {injectScript, isInside} = await load();
  assert.equal(
    injectScript('<html><head lang="en"><title>t</title>', 's'),
    '<html><head lang="en"><script>s</script><title>t</title>',
  );

  assert.equal(
    injectScript('<!DOCTYPE html><p>x</p>', 's'),
    '<!DOCTYPE html><script>s</script><p>x</p>',
  );

  assert.equal(injectScript('<p>x</p>', 's'), '<script>s</script><p>x</p>');
  assert.equal(isInside('/a/b', '/a/b/c'), true);
  assert.equal(isInside('/a/b', '/a/bc'), false);
});

test('a shown preview stays out of the folded work, a failed one stays a tool row', async () => {
  const {emptyTranscript, groupItems, reduce} = await load();
  let seq = 0;
  const ev = (e: object) =>
    ({sessionId: THREAD, seq: seq++, ...e}) as CoreEvent;

  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };

  const events: CoreEvent[] = [
    ev({type: 'turn.started', text: 'show me', at: 1}),
    ev({
      type: 'tool.started',
      callId: 'p1',
      tool: SHOW_PREVIEW,
      input: {title: 'A', dir: 'x'},
    }),
    ev({
      type: 'tool.finished',
      callId: 'p1',
      ok: true,
      summary: 'A',
      output: '',
    }),
    ev({
      type: 'tool.started',
      callId: 'p2',
      tool: SHOW_PREVIEW,
      input: {title: 'B', dir: 'y'},
    }),
    ev({
      type: 'tool.finished',
      callId: 'p2',
      ok: false,
      summary: 'no',
      output: 'Error: no',
    }),
    ev({type: 'assistant.delta', text: 'Here it is.'}),
    ev({type: 'turn.finished', status: 'completed', usage}),
  ];

  const grouped = groupItems(
    reduce(emptyTranscript, {type: 'load', events}).items,
  );

  assert.deepEqual(
    grouped.map(g => g.kind),
    ['user', 'worked', 'preview', 'assistant', 'fork-point'],
  );

  const worked = grouped[1];
  assert.equal(worked?.kind === 'worked' && worked.items[0]?.kind, 'activity');
});
