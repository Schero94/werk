import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, symlink, utimes, writeFile} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import test from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
import {SHOW_PAGE} from '@n8n-loop/protocol/host-api/canvas';
import {previewKey} from '@n8n-loop/protocol/host-api/preview';
import {SHOW_VIEW} from '@n8n-loop/protocol/host-api/views';

import type {StoredBot} from '../src/bots/bots';
import {
  type AppTelegramTokenStore,
  TelegramBridge,
} from '../src/bots/telegram-bridge';
import {
  TELEGRAM_MAX_AUDIO_BYTES,
  TELEGRAM_MAX_CAPTION_LENGTH,
  TELEGRAM_MAX_DOCUMENT_BYTES,
  TELEGRAM_MAX_PHOTO_BYTES,
  TELEGRAM_MAX_VIDEO_BYTES,
  TelegramApiError,
  TelegramClient,
  type TelegramFetch,
  truncateTelegramCaption,
} from '../src/bots/telegram-client';
import {
  detectImageFormat,
  detectMediaFormat,
  extractTelegramTurnMedia,
  renderViewSpecToHtml,
} from '../src/bots/telegram-media';
import {deduplicatePreviewDir} from '../src/canvas/preview-cas';
import {syncedBotMounts} from '../src/runtime';
import type {StoredTelegramSettings} from '../src/stores/settings-store';

test('synced bots include scratch once and never use desktop mounts on cloud-only hosts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bot-mounts-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const scratch = {name: 'bot1', path: join(root, 'bot1')};
  await mkdir(scratch.path);
  const folder = {name: 'work', path: root};
  const sources = [{id: '1', name: 'work', kind: 'folder' as const, path: ''}];
  const mounts = () => [folder, {name: 'missing', path: join(root, 'gone')}];

  assert.deepEqual(syncedBotMounts(scratch.path, false, sources, mounts), [
    folder,
    scratch,
  ]);

  assert.deepEqual(
    syncedBotMounts(scratch.path, false, sources, () => [scratch]),
    [scratch],
  );

  assert.deepEqual(syncedBotMounts(scratch.path, true, sources, mounts), [
    scratch,
  ]);
});

// Minimal valid 1x1 PNG (67 bytes)
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

// Minimal valid GIF89a header + trailer
const TINY_GIF = Buffer.from([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x3b,
]);

// Minimal valid JPEG SOI + EOI
const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff,
  0xd9,
]);

// Minimal ISO BMFF (MP4 / M4V / MOV / M4A) headers with `ftyp` box at bytes 4-7
const TINY_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d,
]);

const TINY_MOV = Buffer.from([
  0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 0x00,
  0x00, 0x02, 0x00, 0x71, 0x74, 0x20, 0x20,
]);

const TINY_M4A = Buffer.from([
  0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0x00,
  0x00, 0x00, 0x00, 0x4d, 0x34, 0x41, 0x20,
]);

// Minimal WebM EBML header
const TINY_WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);

// Minimal WAV (RIFF....WAVE) header
const TINY_WAV = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66,
  0x6d, 0x74, 0x20,
]);

// Minimal MP3 with ID3 tag header and raw MPEG frame sync
const TINY_MP3_ID3 = Buffer.from([
  0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

const TINY_MP3_SYNC = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00]);

// Minimal OggS header
const TINY_OGG = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);

// Minimal fLaC header
const TINY_FLAC = Buffer.from([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22]);

function methodFromUrl(url: string | URL | Request): string {
  const s =
    typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;

  return s.split('/').pop() ?? '';
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  });
}

function makeBot(overrides: Partial<StoredBot> = {}): StoredBot {
  return {
    id: 'bot-media',
    createdAt: 1000,
    updatedAt: 1000,
    name: 'ChartBot',
    projectId: 'proj-media',
    threadId: 'thread-media',
    job: 'Draws charts and reports.',
    policy: 'auto',
    mcpServers: [],
    folders: [],
    routines: [],
    triggers: [],
    showInTelegram: true,
    ...overrides,
  };
}

function makeMemoryTokenStore(initial?: string): AppTelegramTokenStore {
  let current = initial;

  return {
    has: () => current !== undefined,
    get: () => current,
    set: token => {
      current = token ?? undefined;
    },
  };
}

async function flushAsync(ms = 40): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

test('TelegramClient sendPhoto and sendDocument send multipart FormData with topic, caption truncation, and token scrubbing', async () => {
  const token = '999888777:AAFakeSecretTokenForMediaTest';
  const calls: Array<{method: string; form: FormData}> = [];

  const mockFetch: TelegramFetch = async (url, init) => {
    const method = methodFromUrl(url);
    assert.ok(init?.body instanceof FormData, 'expected FormData body');
    calls.push({method, form: init.body});

    return jsonResponse({
      ok: true,
      result: {message_id: calls.length, chat: {id: 123, type: 'private'}},
    });
  };

  const client = new TelegramClient({fetch: mockFetch});

  const longHtmlCaption = `<b>${'A'.repeat(1500)}</b>`;
  await client.sendPhoto(token, {
    chat_id: 123,
    message_thread_id: 501,
    photo: {bytes: TINY_PNG, filename: 'chart.png', contentType: 'image/png'},
    caption: longHtmlCaption,
    parse_mode: 'HTML',
    reply_parameters: {message_id: 42, allow_sending_without_reply: true},
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, 'sendPhoto');
  const photoForm = calls[0]!.form;
  assert.equal(photoForm.get('chat_id'), '123');
  assert.equal(photoForm.get('message_thread_id'), '501');
  assert.equal(photoForm.get('parse_mode'), 'HTML');
  assert.equal(
    photoForm.get('reply_parameters'),
    JSON.stringify({message_id: 42, allow_sending_without_reply: true}),
  );

  const sentCaption = String(photoForm.get('caption'));
  assert.ok(
    sentCaption.length <= TELEGRAM_MAX_CAPTION_LENGTH,
    `caption should be <= 1024 chars, got ${sentCaption.length}`,
  );

  assert.ok(
    sentCaption.startsWith('<b>') && sentCaption.endsWith('</b>'),
    'truncated HTML caption must keep balanced <b> tags',
  );

  const uploadedPhoto = photoForm.get('photo') as File;
  assert.equal(uploadedPhoto.name, 'chart.png');
  assert.equal(uploadedPhoto.type, 'image/png');
  assert.equal(uploadedPhoto.size, TINY_PNG.byteLength);

  // sendDocument with HTML caption
  await client.sendDocument(token, {
    chat_id: 123,
    message_thread_id: 501,
    document: {
      bytes: Buffer.from('<svg></svg>', 'utf8'),
      filename: 'diagram.svg',
      contentType: 'image/svg+xml',
    },
    caption: '<b>Architecture</b>',
    parse_mode: 'HTML',
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.method, 'sendDocument');
  const docFile = calls[1]!.form.get('document') as File;
  assert.equal(docFile.name, 'diagram.svg');
  assert.equal(calls[1]!.form.get('message_thread_id'), '501');

  // Token scrubbing on network error
  const failingClient = new TelegramClient({
    fetch: async () => {
      throw new Error(
        `fetch failed for https://api.telegram.org/bot${token}/sendPhoto`,
      );
    },
  });

  await assert.rejects(
    () =>
      failingClient.sendPhoto(token, {
        chat_id: 123,
        photo: {bytes: TINY_PNG, filename: 'a.png', contentType: 'image/png'},
      }),
    (err: unknown) => {
      assert.ok(err instanceof TelegramApiError);
      assert.ok(
        !err.message.includes(token),
        'token must be scrubbed from error',
      );

      assert.ok(err.message.includes('[REDACTED]'));

      return true;
    },
  );
});

test('TelegramClient falls back from sendPhoto to sendDocument on >10MB or dimension errors, and falls back to plain caption on 400 parse errors', async () => {
  const token = '123456:AAFallbackTestToken';
  const calls: Array<{method: string; form: FormData}> = [];

  const mockFetch: TelegramFetch = async (url, init) => {
    const method = methodFromUrl(url);
    const form = init?.body as FormData;
    calls.push({method, form});

    // Reject sendPhoto dimensions on first attempt
    if (method === 'sendPhoto' && form.get('caption') === 'tall-chart') {
      return jsonResponse(
        {
          ok: false,
          error_code: 400,
          description: 'Bad Request: PHOTO_INVALID_DIMENSIONS',
        },
        400,
      );
    }

    // Reject HTML parse on first attempt when parse_mode is HTML and caption has bad tag
    if (
      form.get('parse_mode') === 'HTML' &&
      String(form.get('caption') ?? '').includes('<bad>')
    ) {
      return jsonResponse(
        {
          ok: false,
          error_code: 400,
          description:
            "Bad Request: can't parse entities: Unsupported start tag",
        },
        400,
      );
    }

    return jsonResponse({
      ok: true,
      result: {message_id: calls.length, chat: {id: 123, type: 'private'}},
    });
  };

  const client = new TelegramClient({fetch: mockFetch});

  // 1. Dimension rejection -> automatic sendDocument fallback
  await client.sendPhoto(token, {
    chat_id: 123,
    message_thread_id: 99,
    photo: {bytes: TINY_PNG, filename: 'tall.png', contentType: 'image/png'},
    caption: 'tall-chart',
  });

  assert.equal(calls[0]!.method, 'sendPhoto');
  assert.equal(calls[1]!.method, 'sendDocument');
  assert.equal(calls[1]!.form.get('message_thread_id'), '99');

  // 2. HTML parse error -> plain-text caption retry
  calls.length = 0;
  await client.sendPhoto(token, {
    chat_id: 123,
    photo: {bytes: TINY_PNG, filename: 'p.png', contentType: 'image/png'},
    caption: '<bad>Hello</bad>',
    parse_mode: 'HTML',
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.form.get('parse_mode'), 'HTML');
  assert.equal(calls[1]!.form.get('parse_mode'), null);
  assert.equal(calls[1]!.form.get('caption'), 'Hello');

  // 3. >10 MB photo -> skips sendPhoto and uses sendDocument directly
  calls.length = 0;
  const largePhoto = new Uint8Array(TELEGRAM_MAX_PHOTO_BYTES + 1);
  await client.sendPhoto(token, {
    chat_id: 123,
    photo: {bytes: largePhoto, filename: 'huge.png', contentType: 'image/png'},
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, 'sendDocument');

  // 4. >50 MB document -> rejected immediately without network call
  calls.length = 0;
  const tooLarge = new Uint8Array(TELEGRAM_MAX_DOCUMENT_BYTES + 1);
  await assert.rejects(
    () =>
      client.sendDocument(token, {
        chat_id: 123,
        document: {
          bytes: tooLarge,
          filename: 'giant.bin',
          contentType: 'application/octet-stream',
        },
      }),
    TelegramApiError,
  );

  assert.equal(calls.length, 0);

  // Caption helper truncates plain text cleanly
  const truncated = truncateTelegramCaption('x'.repeat(2000));
  assert.equal(truncated.length, TELEGRAM_MAX_CAPTION_LENGTH);
  assert.ok(truncated.endsWith('…'));
});

test('extractTelegramTurnMedia extracts valid local images, inline base64 images, and ignores invalid files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tg-media-test-'));
  const dir = join(root, 'workspace');

  try {
    await mkdir(dir);
    const outside = join(root, 'outside.gif');
    await writeFile(outside, TINY_GIF);
    await symlink(outside, join(dir, 'symlink.gif'));

    const pngPath = join(dir, 'revenue.png');
    const gifPath = join(dir, 'anim.gif');
    const jpegPath = join(dir, 'photo.jpg');
    const fakePngPath = join(dir, 'not-really.png');

    await writeFile(pngPath, TINY_PNG);
    await writeFile(gifPath, TINY_GIF);
    await writeFile(jpegPath, TINY_JPEG);
    await writeFile(fakePngPath, 'this is plain text, not a png');

    assert.equal(detectImageFormat(TINY_PNG)?.kind, 'photo');
    assert.equal(detectImageFormat(TINY_GIF)?.kind, 'document');
    assert.equal(detectImageFormat(TINY_JPEG)?.kind, 'photo');
    assert.equal(detectImageFormat(Buffer.from('plain text')), null);

    const turnEvents: CoreEvent[] = [
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 1,
        callId: 'c1',
        tool: 'write_file',
        input: {path: 'revenue.png'},
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 2,
        callId: 'c1',
        ok: true,
        summary: 'wrote revenue.png',
        output: `Saved chart to ${jpegPath}`,
      },
    ];

    const dataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`;
    const reply = [
      'Here are the visuals:',
      `![Duplicate inline](${dataUrl})`,
      `![Animation](${gifPath})`,
      `![Fake](${fakePngPath})`,
      '![Missing](/nonexistent/does-not-exist.png)',
    ].join('\n');

    const media = await extractTelegramTurnMedia(turnEvents, reply, {
      workspaceDirs: [{name: 'workspace', path: dir}],
    });

    // TINY_PNG appears both inline and in revenue.png -> deduplicated by content hash!
    // Only the GIF is linked. The JPEG in write_file's output is unrelated.
    assert.equal(media.length, 2);
    assert.equal(media[0]!.kind, 'photo');
    assert.equal(media[0]!.contentType, 'image/png');
    assert.equal(media[1]!.kind, 'document');
    assert.equal(media[1]!.contentType, 'image/gif');
    assert.equal(media[1]!.caption, 'Animation');

    const outsideMedia = await extractTelegramTurnMedia(
      [],
      `![absolute](${outside})\n![traversal](../outside.gif)\n![symlink](./symlink.gif)`,
      {workspaceDirs: [{name: 'workspace', path: dir}]},
    );

    assert.deepEqual(outsideMedia, []);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('extractTelegramTurnMedia follows sandbox mount names and checks paths before and after resolving links', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tg-mounts-'));
  const project = join(root, 'myproj');
  const docs = join(root, 'docs');
  // The stored mount names are deliberately reversed relative to the basenames.
  const workspaceDirs = [
    {name: 'docs', path: project},
    {name: 'myproj', path: docs},
  ];

  try {
    await mkdir(project);
    await mkdir(docs);
    const chart = join(project, 'chart.png');
    await writeFile(chart, TINY_PNG);
    await symlink(chart, join(root, 'outside.png'));
    await symlink(chart, join(docs, 'cross.png'));
    await symlink(project, join(root, 'outside'), 'dir');
    await writeFile(
      join(project, 'index.html'),
      '<html><body>private</body></html>',
    );

    for (const path of ['docs/chart.png', `~/${relative(homedir(), chart)}`]) {
      const items = await extractTelegramTurnMedia([], `[chart](${path})`, {
        workspaceDirs,
      });

      assert.equal(items[0]?.filename, 'chart.png');
    }

    for (const path of [
      'chart.png',
      'myproj/chart.png',
      'myproj/cross.png',
      join(root, 'outside.png'),
      `/${chart}`,
      `file:////${chart}`,
      String.raw`\\server\share\chart.png`,
      String.raw`\\?\C:\chart.png`,
      'file://server/share/chart.png',
    ]) {
      assert.deepEqual(
        await extractTelegramTurnMedia([], `[chart](${path})`, {workspaceDirs}),
        [],
        path,
      );
    }

    for (const dir of ['docs', join(root, 'outside'), `/${project}`]) {
      const items = await extractTelegramTurnMedia(
        [
          {
            type: 'tool.started',
            sessionId: 's',
            seq: 1,
            callId: 'p',
            tool: SHOW_PAGE,
            input: {title: 'Page', dir},
          },
          {
            type: 'tool.finished',
            sessionId: 's',
            seq: 2,
            callId: 'p',
            ok: true,
            summary: 'ok',
          },
        ],
        '',
        {workspaceDirs},
      );

      assert.equal(items.length, dir === 'docs' ? 1 : 0, dir);
    }
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('extractTelegramTurnMedia sends interactive canvas pages as standalone HTML without screenshotting', async () => {
  for (const html of [
    '<script>canvas.chart({})</script>',
    '<pre class="mermaid">graph TD; A-->B</pre>',
    '<script>canvas.diagram({})</script>',
  ]) {
    let renders = 0;
    const items = await extractTelegramTurnMedia(
      [
        {
          type: 'tool.started',
          sessionId: 's',
          seq: 1,
          callId: 'p',
          tool: SHOW_PAGE,
          input: {title: 'Page', html},
        },
        {
          type: 'tool.finished',
          sessionId: 's',
          seq: 2,
          callId: 'p',
          ok: true,
          summary: 'ok',
        },
      ],
      '',
      {
        renderHtmlToPng: async () => {
          renders++;

          return TINY_PNG;
        },
      },
    );

    assert.equal(renders, 0);
    assert.equal(items[0]?.filename, 'page.html');
    assert.ok(items[0]);
    const content = Buffer.from(items[0].bytes).toString();
    assert.ok(content.includes(html));
    assert.ok(content.includes('data:font/woff2;base64,'));
    if (!html.includes('chart'))
      assert.ok(content.includes('data:text/javascript;base64,'));
  }
});

test('extractTelegramTurnMedia renders show_page and show_view to PNG when renderer is provided, and falls back gracefully without one', async () => {
  const svgMarkup =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect width="200" height="80" fill="#2563eb"/></svg>';

  const viewSpec = {
    root: 'stack',
    elements: {
      stack: {type: 'Stack', props: {}, children: ['stats', 'chart']},
      stats: {
        type: 'Stats',
        props: {
          items: [
            {label: 'MRR', value: '$42k', change: '+12%', good: true},
            {label: 'Churn', value: '1.2%', change: '-0.3%', good: true},
          ],
        },
      },
      chart: {
        type: 'Chart',
        props: {
          type: 'bar',
          values: [10, 22, 35, 42],
          labels: ['Q1', 'Q2', 'Q3', 'Q4'],
          good: true,
        },
      },
    },
  };

  // Verify view HTML renderer includes title, stats, and SVG chart
  const viewHtml = renderViewSpecToHtml({
    title: 'Quarterly Growth',
    meta: '2026',
    spec: viewSpec as never,
  });

  assert.ok(viewHtml.includes('Quarterly Growth'));
  assert.ok(viewHtml.includes('$42k'));
  assert.ok(viewHtml.includes('<svg'));

  const turnEvents: CoreEvent[] = [
    // First revision of show_page in group 'arch' (should be superseded by second revision)
    {
      type: 'tool.started',
      sessionId: 's1',
      seq: 1,
      callId: 'p1',
      tool: SHOW_PAGE,
      input: {title: 'Arch v1', group: 'arch', html: '<div>old</div>'},
    },
    {
      type: 'tool.finished',
      sessionId: 's1',
      seq: 2,
      callId: 'p1',
      ok: true,
      summary: 'ok',
    },
    // Second revision of show_page in group 'arch' (HTML page)
    {
      type: 'tool.started',
      sessionId: 's1',
      seq: 3,
      callId: 'p2',
      tool: SHOW_PAGE,
      input: {
        title: 'System Architecture',
        group: 'arch',
        html: '<div class="card"><h1>System Architecture</h1></div>',
      },
    },
    {
      type: 'tool.finished',
      sessionId: 's1',
      seq: 4,
      callId: 'p2',
      ok: true,
      summary: 'ok',
    },
    // Standalone SVG show_page
    {
      type: 'tool.started',
      sessionId: 's1',
      seq: 5,
      callId: 'p3',
      tool: SHOW_PAGE,
      input: {title: 'Flow SVG', group: 'flow', html: svgMarkup},
    },
    {
      type: 'tool.finished',
      sessionId: 's1',
      seq: 6,
      callId: 'p3',
      ok: true,
      summary: 'ok',
    },
    // Visual show_view card
    {
      type: 'tool.started',
      sessionId: 's1',
      seq: 7,
      callId: 'v1',
      tool: SHOW_VIEW,
      input: {title: 'Quarterly Growth', spec: viewSpec},
    },
    {
      type: 'tool.finished',
      sessionId: 's1',
      seq: 8,
      callId: 'v1',
      ok: true,
      summary: 'ok',
    },
  ];

  // Case A: With headless PNG renderer available -> all 3 rendered as distinct PNG photos
  let renderCount = 0;
  const rendered = await extractTelegramTurnMedia(turnEvents, 'Summary text', {
    renderHtmlToPng: async () => {
      renderCount += 1;

      // Vary trailing comment bytes so each rendered PNG has a distinct content hash
      return Buffer.concat([TINY_PNG, Buffer.from([renderCount])]);
    },
  });

  assert.equal(renderCount, 3);
  assert.equal(rendered.length, 3);
  assert.equal(rendered[0]!.kind, 'photo');
  assert.equal(rendered[0]!.filename, 'system-architecture.png');
  assert.equal(rendered[0]!.caption, 'System Architecture');
  assert.equal(rendered[1]!.kind, 'photo');
  assert.equal(rendered[1]!.filename, 'flow-svg.png');
  assert.equal(rendered[2]!.kind, 'photo');
  assert.equal(rendered[2]!.filename, 'quarterly-growth.png');

  // Case B: Without renderer -> show_page falls back to .html and .svg documents; show_view skipped cleanly
  const fallback = await extractTelegramTurnMedia(turnEvents, 'Summary text');
  assert.equal(fallback.length, 2);
  assert.equal(fallback[0]!.kind, 'document');
  assert.equal(fallback[0]!.filename, 'system-architecture.html');
  assert.equal(fallback[0]!.contentType, 'text/html; charset=utf-8');
  assert.equal(fallback[1]!.kind, 'document');
  assert.equal(fallback[1]!.filename, 'flow-svg.svg');
  assert.equal(fallback[1]!.contentType, 'image/svg+xml');
  assert.equal(Buffer.from(fallback[1]!.bytes).toString('utf8'), svgMarkup);

  // Case C: Renderer throws -> falls back cleanly without crashing
  const resilient = await extractTelegramTurnMedia(turnEvents, 'Summary text', {
    renderHtmlToPng: async () => {
      throw new Error('offscreen window crashed');
    },
  });

  assert.equal(resilient.length, 2);
  assert.equal(resilient[0]!.filename, 'system-architecture.html');
  assert.equal(resilient[1]!.filename, 'flow-svg.svg');
});

test('TelegramBridge delivers outbound media in the originating topic, caps per turn, and never blocks text on media failure', async () => {
  const token = '555666777:AAOriginatingTopicMediaToken';
  let bot = makeBot();
  const threadEvents: CoreEvent[] = [];

  const sentMessages: Array<{
    chat_id: number;
    message_thread_id?: number;
    text: string;
  }> = [];

  const sentMedia: Array<{
    method: 'sendPhoto' | 'sendDocument';
    chat_id: string;
    message_thread_id: string | null;
    filename: string;
    caption: string | null;
  }> = [];

  let failFirstPhoto = true;
  let updatesServed = false;

  const mockFetch: TelegramFetch = async (url, init) => {
    const method = methodFromUrl(url);

    if (method === 'getUpdates') {
      if (!updatesServed) {
        updatesServed = true;

        return jsonResponse({
          ok: true,
          result: [
            {
              update_id: 1,
              message: {
                message_id: 10,
                message_thread_id: 501,
                from: {id: 777001, is_bot: false, first_name: 'Owner'},
                chat: {id: 777001, type: 'private'},
                text: 'Show me this week charts',
              },
            },
          ],
        });
      }

      // Hold subsequent long-polls until aborted on bridge.dispose()
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      });
    }

    if (method === 'sendMessage') {
      const body = JSON.parse(String(init?.body)) as {
        chat_id: number;
        message_thread_id?: number;
        text: string;
      };

      sentMessages.push(body);

      return jsonResponse({
        ok: true,
        result: {
          message_id: sentMessages.length,
          chat: {id: body.chat_id, type: 'private'},
        },
      });
    }

    if (method === 'sendPhoto' || method === 'sendDocument') {
      const form = init?.body as FormData;
      const field = method === 'sendPhoto' ? 'photo' : 'document';
      const file = form.get(field) as File;

      if (method === 'sendPhoto' && failFirstPhoto) {
        failFirstPhoto = false;

        return jsonResponse(
          {ok: false, error_code: 500, description: 'Internal error'},
          500,
        );
      }

      sentMedia.push({
        method,
        chat_id: String(form.get('chat_id')),
        message_thread_id: form.get('message_thread_id') as string | null,
        filename: file.name,
        caption: form.get('caption') as string | null,
      });

      return jsonResponse({
        ok: true,
        result: {
          message_id: 100 + sentMedia.length,
          chat: {id: 777001, type: 'private'},
        },
      });
    }

    return jsonResponse({ok: true, result: true});
  };

  let pngSeq = 0;
  let deliveredResolve!: () => void;
  const delivered = new Promise<void>(resolve => {
    deliveredResolve = resolve;
  });

  let tgSettings: StoredTelegramSettings | undefined = {
    enabled: true,
    botUsername: 'chart_loop_bot',
    ownerChatId: 777001,
    ownerUserId: 777001,
    generalBotId: bot.id,
    botTopics: {[bot.id]: 501},
  };

  const bridge = new TelegramBridge({
    token: makeMemoryTokenStore(token),
    getSettings: () => tgSettings,
    updateSettings: updater => {
      tgSettings = updater(tgSettings);

      return tgSettings;
    },
    publicSettings: () => ({
      enabled: Boolean(tgSettings?.enabled),
      hasToken: true,
      status: 'connected',
      ...(tgSettings?.botUsername && {botUsername: tgSettings.botUsername}),
      ...(tgSettings?.ownerUserId !== undefined && {
        ownerUserId: tgSettings.ownerUserId,
      }),
      ...(tgSettings?.ownerChatId !== undefined && {
        ownerChatId: tgSettings.ownerChatId,
      }),
      ...(tgSettings?.generalBotId && {generalBotId: tgSettings.generalBotId}),
      ...(tgSettings?.botTopics && {botTopics: tgSettings.botTopics}),
    }),
    allBots: () => [bot],
    getBot: id => (id === bot.id ? bot : undefined),
    botOfThread: tid => (tid === bot.threadId ? bot : undefined),
    setBotShowInTelegram: (_id, show) => {
      bot = {...bot, showInTelegram: show};

      return bot;
    },
    deliver: (_tid, msg) => {
      // Simulate turn starting with the inbound Telegram message and producing 6 show_page diagrams (> cap of 5)
      threadEvents.push({
        type: 'turn.started',
        sessionId: 's1',
        seq: 1,
        text: msg.text,
      });

      for (let i = 1; i <= 6; i += 1) {
        threadEvents.push({
          type: 'tool.started',
          sessionId: 's1',
          seq: i * 2,
          callId: `call-${i}`,
          tool: SHOW_PAGE,
          input: {
            title: `Chart ${i}`,
            group: `chart-${i}`,
            html: `<div>Chart ${i}</div>`,
          },
        });

        threadEvents.push({
          type: 'tool.finished',
          sessionId: 's1',
          seq: i * 2 + 1,
          callId: `call-${i}`,
          ok: true,
          summary: `showed Chart ${i}`,
        });
      }

      threadEvents.push({
        type: 'assistant.delta',
        sessionId: 's1',
        seq: 20,
        text: 'Here are the updated charts.',
      });

      threadEvents.push({
        type: 'turn.finished',
        sessionId: 's1',
        seq: 21,
        status: 'completed',
        usage: {inputTokens: 10, outputTokens: 10},
      });

      deliveredResolve();

      return null;
    },
    events: () => threadEvents,
    running: () => false,
    settingsChanged: () => {},
    botsChanged: () => {},
    client: new TelegramClient({fetch: mockFetch}),
    renderHtmlToPng: async () => {
      pngSeq += 1;

      return Buffer.concat([TINY_PNG, Buffer.from([pngSeq])]);
    },
  });

  bridge.start();
  await delivered;
  bridge.onTurnFinished(bot.threadId);
  await flushAsync(80);

  // Text reply delivered first to topic 501
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0]!.chat_id, 777001);
  assert.equal(sentMessages[0]!.message_thread_id, 501);
  assert.ok(sentMessages[0]!.text.includes('Here are the updated charts.'));

  // 6 diagrams were produced, capped at 5; 1st photo failed with 500 -> remaining 4 still delivered to topic 501!
  assert.equal(pngSeq, 5, 'should cap extraction/rendering at 5 media items');
  assert.equal(
    sentMedia.length,
    4,
    'remaining 4 media items should still succeed after 1st fails',
  );

  for (const m of sentMedia) {
    assert.equal(m.method, 'sendPhoto');
    assert.equal(m.chat_id, '777001');
    assert.equal(m.message_thread_id, '501');
  }

  bridge.stop();
});

test('TelegramBridge delivers document fallback on headless hosts and recovers when a media topic is deleted', async () => {
  const token = '888999000:AAHeadlessFallbackToken';
  let bot = makeBot({
    routines: [
      {
        id: 'r-daily',
        prompt: 'Daily latency report',
        schedule: {kind: 'daily', time: '09:00'},
        enabled: true,
        nextRunAt: null,
        lastRunAt: null,
      },
    ],
  });

  let tgSettings: StoredTelegramSettings | undefined = {
    enabled: true,
    botUsername: 'chart_loop_bot',
    ownerChatId: 777001,
    ownerUserId: 777001,
    generalBotId: bot.id,
    botTopics: {[bot.id]: 901},
  };

  const sentDocs: Array<{
    chat_id: string;
    message_thread_id: string | null;
    filename: string;
  }> = [];

  let rejectedTopicOnce = false;

  const mockFetch: TelegramFetch = async (url, init) => {
    const method = methodFromUrl(url);

    if (method === 'sendMessage') {
      return jsonResponse({
        ok: true,
        result: {message_id: 1, chat: {id: 777001, type: 'private'}},
      });
    }

    if (method === 'sendDocument') {
      const form = init?.body as FormData;
      const threadId = form.get('message_thread_id') as string | null;

      if (threadId === '901' && !rejectedTopicOnce) {
        rejectedTopicOnce = true;

        return jsonResponse(
          {
            ok: false,
            error_code: 400,
            description: 'Bad Request: message thread not found',
          },
          400,
        );
      }

      const file = form.get('document') as File;
      sentDocs.push({
        chat_id: String(form.get('chat_id')),
        message_thread_id: threadId,
        filename: file.name,
      });

      return jsonResponse({
        ok: true,
        result: {message_id: 2, chat: {id: 777001, type: 'private'}},
      });
    }

    return jsonResponse({ok: true, result: true});
  };

  const events: CoreEvent[] = [
    {
      type: 'turn.started',
      sessionId: 's1',
      seq: 1,
      text: 'Daily latency report',
      intent: {kind: 'routine', routineId: 'r-daily'},
    },
    {
      type: 'tool.started',
      sessionId: 's1',
      seq: 2,
      callId: 'page-1',
      tool: SHOW_PAGE,
      input: {
        title: 'Latency Breakdown',
        html: '<div><p>p95: 120ms</p></div>',
      },
    },
    {
      type: 'tool.finished',
      sessionId: 's1',
      seq: 3,
      callId: 'page-1',
      ok: true,
      summary: 'ok',
    },
    {
      type: 'assistant.delta',
      sessionId: 's1',
      seq: 4,
      text: 'p95 latency is 120ms.',
    },
    {
      type: 'turn.finished',
      sessionId: 's1',
      seq: 5,
      status: 'completed',
      usage: {inputTokens: 10, outputTokens: 10},
    },
  ];

  // No renderHtmlToPng provided -> headless Linux server fallback to .html document
  const bridge = new TelegramBridge({
    token: makeMemoryTokenStore(token),
    getSettings: () => tgSettings,
    updateSettings: updater => {
      tgSettings = updater(tgSettings);

      return tgSettings;
    },
    publicSettings: () => ({
      enabled: Boolean(tgSettings?.enabled),
      hasToken: true,
      status: 'connected',
      ...(tgSettings?.botUsername && {botUsername: tgSettings.botUsername}),
      ...(tgSettings?.ownerUserId !== undefined && {
        ownerUserId: tgSettings.ownerUserId,
      }),
      ...(tgSettings?.ownerChatId !== undefined && {
        ownerChatId: tgSettings.ownerChatId,
      }),
      ...(tgSettings?.generalBotId && {generalBotId: tgSettings.generalBotId}),
      ...(tgSettings?.botTopics && {botTopics: tgSettings.botTopics}),
    }),
    allBots: () => [bot],
    getBot: id => (id === bot.id ? bot : undefined),
    botOfThread: tid => (tid === bot.threadId ? bot : undefined),
    setBotShowInTelegram: (_id, show) => {
      bot = {...bot, showInTelegram: show};

      return bot;
    },
    deliver: () => null,
    events: () => events,
    running: () => false,
    settingsChanged: () => {},
    botsChanged: () => {},
    client: new TelegramClient({fetch: mockFetch}),
  });

  bridge.onTurnFinished(bot.threadId);
  await flushAsync(80);

  assert.equal(rejectedTopicOnce, true);
  assert.equal(sentDocs.length, 1);
  assert.equal(sentDocs[0]!.chat_id, '777001');
  assert.equal(
    sentDocs[0]!.message_thread_id,
    null,
    'should retry in General after stale topic 901 is rejected',
  );

  assert.equal(sentDocs[0]!.filename, 'latency-breakdown.html');
  assert.equal(
    Object.keys(tgSettings?.botTopics ?? {}).length,
    0,
    'stale topic 901 should be removed',
  );

  bridge.stop();
});

test('TelegramClient sendVideo and sendAudio send multipart FormData with streaming flag, topic, caption fallback, 50 MB cap, and token scrubbing', async () => {
  const token = '444555666:AAFakeSecretTokenForVideoAudioTest';
  const calls: Array<{method: string; form: FormData}> = [];

  const mockFetch: TelegramFetch = async (url, init) => {
    const method = methodFromUrl(url);
    assert.ok(init?.body instanceof FormData, 'expected FormData body');
    const form = init.body;
    calls.push({method, form});

    if (
      form.get('parse_mode') === 'HTML' &&
      String(form.get('caption') ?? '').includes('<bad>')
    ) {
      return jsonResponse(
        {
          ok: false,
          error_code: 400,
          description:
            "Bad Request: can't parse entities: Unsupported start tag",
        },
        400,
      );
    }

    return jsonResponse({
      ok: true,
      result: {message_id: calls.length, chat: {id: 123, type: 'private'}},
    });
  };

  const client = new TelegramClient({fetch: mockFetch});

  // 1. sendVideo with long HTML caption, topic, and default supports_streaming: true
  const longHtmlCaption = `<b>${'V'.repeat(1500)}</b>`;
  await client.sendVideo(token, {
    chat_id: 123,
    message_thread_id: 707,
    video: {bytes: TINY_MP4, filename: 'demo.mp4', contentType: 'video/mp4'},
    caption: longHtmlCaption,
    parse_mode: 'HTML',
    reply_parameters: {message_id: 19, allow_sending_without_reply: true},
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, 'sendVideo');
  const videoForm = calls[0]!.form;
  assert.equal(videoForm.get('chat_id'), '123');
  assert.equal(videoForm.get('message_thread_id'), '707');
  assert.equal(videoForm.get('supports_streaming'), 'true');
  assert.equal(videoForm.get('parse_mode'), 'HTML');
  assert.equal(
    videoForm.get('reply_parameters'),
    JSON.stringify({message_id: 19, allow_sending_without_reply: true}),
  );

  const sentVideoCaption = String(videoForm.get('caption'));
  assert.ok(sentVideoCaption.length <= TELEGRAM_MAX_CAPTION_LENGTH);
  assert.ok(
    sentVideoCaption.startsWith('<b>') && sentVideoCaption.endsWith('</b>'),
  );

  const uploadedVideo = videoForm.get('video') as File;
  assert.equal(uploadedVideo.name, 'demo.mp4');
  assert.equal(uploadedVideo.type, 'video/mp4');
  assert.equal(uploadedVideo.size, TINY_MP4.byteLength);

  // 2. sendVideo plain-text caption fallback on 400 parse error (preserves supports_streaming)
  calls.length = 0;
  await client.sendVideo(token, {
    chat_id: 123,
    message_thread_id: 707,
    video: {bytes: TINY_MP4, filename: 'demo.mp4', contentType: 'video/mp4'},
    caption: '<bad>Clip</bad>',
    parse_mode: 'HTML',
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.form.get('parse_mode'), 'HTML');
  assert.equal(calls[1]!.form.get('parse_mode'), null);
  assert.equal(calls[1]!.form.get('caption'), 'Clip');
  assert.equal(calls[1]!.form.get('supports_streaming'), 'true');

  // 3. sendAudio with HTML caption and 400 parse fallback
  calls.length = 0;
  await client.sendAudio(token, {
    chat_id: 123,
    message_thread_id: 707,
    audio: {bytes: TINY_WAV, filename: 'voice.wav', contentType: 'audio/wav'},
    caption: '<bad>Voiceover</bad>',
    parse_mode: 'HTML',
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.method, 'sendAudio');
  assert.equal(calls[0]!.form.get('message_thread_id'), '707');
  assert.equal(calls[1]!.form.get('parse_mode'), null);
  assert.equal(calls[1]!.form.get('caption'), 'Voiceover');
  const uploadedAudio = calls[1]!.form.get('audio') as File;
  assert.equal(uploadedAudio.name, 'voice.wav');
  assert.equal(uploadedAudio.type, 'audio/wav');
  assert.equal(uploadedAudio.size, TINY_WAV.byteLength);

  // 4. 50 MB upload cap enforced before network call for both sendVideo and sendAudio
  calls.length = 0;
  const oversizedVideo = new Uint8Array(TELEGRAM_MAX_VIDEO_BYTES + 1);
  await assert.rejects(
    () =>
      client.sendVideo(token, {
        chat_id: 123,
        video: {
          bytes: oversizedVideo,
          filename: 'huge.mp4',
          contentType: 'video/mp4',
        },
      }),
    TelegramApiError,
  );

  const oversizedAudio = new Uint8Array(TELEGRAM_MAX_AUDIO_BYTES + 1);
  await assert.rejects(
    () =>
      client.sendAudio(token, {
        chat_id: 123,
        audio: {
          bytes: oversizedAudio,
          filename: 'huge.wav',
          contentType: 'audio/wav',
        },
      }),
    TelegramApiError,
  );

  assert.equal(calls.length, 0);

  // 5. Token scrubbing on network error for sendVideo and sendAudio
  const failingClient = new TelegramClient({
    fetch: async url => {
      throw new Error(`fetch failed for ${String(url)}`);
    },
  });

  for (const op of [
    () =>
      failingClient.sendVideo(token, {
        chat_id: 123,
        video: {bytes: TINY_MP4, filename: 'v.mp4', contentType: 'video/mp4'},
      }),
    () =>
      failingClient.sendAudio(token, {
        chat_id: 123,
        audio: {bytes: TINY_OGG, filename: 'a.ogg', contentType: 'audio/ogg'},
      }),
  ]) {
    await assert.rejects(op, (err: unknown) => {
      assert.ok(err instanceof TelegramApiError);
      assert.ok(!err.message.includes(token));
      assert.ok(err.message.includes('[REDACTED]'));

      return true;
    });
  }
});

test('detectMediaFormat validates magic bytes for video and audio formats and rejects invalid payloads', () => {
  assert.deepEqual(detectMediaFormat(TINY_MP4, '.mp4'), {
    ext: 'mp4',
    contentType: 'video/mp4',
    kind: 'video',
  });

  assert.deepEqual(detectMediaFormat(TINY_MP4, '.m4v'), {
    ext: 'm4v',
    contentType: 'video/mp4',
    kind: 'video',
  });

  assert.deepEqual(detectMediaFormat(TINY_MOV, '.mov'), {
    ext: 'mov',
    contentType: 'video/quicktime',
    kind: 'video',
  });

  assert.deepEqual(detectMediaFormat(TINY_WEBM, '.webm'), {
    ext: 'webm',
    contentType: 'video/webm',
    kind: 'video',
  });

  assert.deepEqual(detectMediaFormat(TINY_WAV, '.wav'), {
    ext: 'wav',
    contentType: 'audio/wav',
    kind: 'audio',
  });

  assert.deepEqual(detectMediaFormat(TINY_MP3_ID3, '.mp3'), {
    ext: 'mp3',
    contentType: 'audio/mpeg',
    kind: 'audio',
  });

  assert.deepEqual(detectMediaFormat(TINY_MP3_SYNC, '.mp3'), {
    ext: 'mp3',
    contentType: 'audio/mpeg',
    kind: 'audio',
  });

  assert.deepEqual(detectMediaFormat(TINY_OGG, '.ogg'), {
    ext: 'ogg',
    contentType: 'audio/ogg',
    kind: 'audio',
  });

  assert.deepEqual(detectMediaFormat(TINY_M4A, '.m4a'), {
    ext: 'm4a',
    contentType: 'audio/mp4',
    kind: 'audio',
  });

  assert.deepEqual(detectMediaFormat(TINY_FLAC, '.flac'), {
    ext: 'flac',
    contentType: 'audio/flac',
    kind: 'audio',
  });

  // Invalid / mismatched bytes rejected
  const textBytes = Buffer.from('not media at all');
  assert.equal(detectMediaFormat(textBytes, '.mp4'), null);
  assert.equal(detectMediaFormat(textBytes, '.wav'), null);
  assert.equal(detectMediaFormat(textBytes, '.mp3'), null);
  assert.equal(detectMediaFormat(textBytes, '.ogg'), null);
  assert.equal(detectMediaFormat(TINY_PNG, '.mp4'), null);
  assert.equal(detectMediaFormat(TINY_MP4, '.wav'), null);
});

test('extractTelegramTurnMedia extracts video and audio from markdown links, backticks, and bare paths while enforcing workspace containment', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tg-av-media-test-'));
  const workspace = join(root, 'workspace');
  const outside = join(root, 'outside');

  try {
    await mkdir(join(workspace, 'clips'), {recursive: true});
    await mkdir(outside, {recursive: true});

    const mp4Path = join(workspace, 'clips', 'demo.mp4');
    const wavPath = join(workspace, 'voice.wav');
    const mp3Path = join(workspace, 'track.mp3');
    const oggPath = join(workspace, 'note.ogg');
    const fakeMp4Path = join(workspace, 'fake.mp4');
    const symlinkInsidePath = join(workspace, 'demo-alias.mp4');
    const outsideMp4Path = join(outside, 'secret.mp4');
    const escapingSymlinkPath = join(workspace, 'escape.mp4');

    await writeFile(mp4Path, TINY_MP4);
    await writeFile(wavPath, TINY_WAV);
    await writeFile(mp3Path, TINY_MP3_ID3);
    await writeFile(oggPath, TINY_OGG);
    await writeFile(fakeMp4Path, 'plain text pretending to be mp4');
    await writeFile(
      outsideMp4Path,
      Buffer.concat([TINY_MP4, Buffer.from([9])]),
    );

    await symlink(mp4Path, symlinkInsidePath);
    await symlink(outsideMp4Path, escapingSymlinkPath);

    const reply = [
      'Rendered outputs:',
      '- [Product Demo](clips/demo.mp4)',
      '- Voiceover: `voice.wav`',
      `- Bare relative: ./track.mp3 and absolute ${oggPath}`,
      `- Duplicate via symlink: ${symlinkInsidePath}`,
      `- Fake video: ${fakeMp4Path}`,
      `- Outside absolute: ${outsideMp4Path}`,
      '- Traversal attempt: ../outside/secret.mp4',
      `- Escaping symlink: ${escapingSymlinkPath}`,
    ].join('\n');

    const media = await extractTelegramTurnMedia([], reply, {
      turnStartedAtMs: Date.now() - 500,
      workspaceDirs: [{name: 'workspace', path: workspace}],
    });

    assert.equal(media.length, 4);

    assert.equal(media[0]!.kind, 'video');
    assert.equal(media[0]!.filename, 'demo.mp4');
    assert.equal(media[0]!.contentType, 'video/mp4');
    assert.equal(media[0]!.caption, 'Product Demo');

    assert.equal(media[1]!.kind, 'audio');
    assert.equal(media[1]!.filename, 'voice.wav');
    assert.equal(media[1]!.contentType, 'audio/wav');

    assert.equal(media[2]!.kind, 'audio');
    assert.equal(media[2]!.filename, 'track.mp3');
    assert.equal(media[2]!.contentType, 'audio/mpeg');

    assert.equal(media[3]!.kind, 'audio');
    assert.equal(media[3]!.filename, 'note.ogg');
    assert.equal(media[3]!.contentType, 'audio/ogg');

    // Without workspaceDirs, no local files are loaded.
    const noWorkspace = await extractTelegramTurnMedia([], reply, {
      workspaceDirs: [],
    });

    assert.equal(noWorkspace.length, 0);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('TelegramBridge delivers video and audio attachments in the active topic with error isolation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tg-bridge-av-test-'));

  try {
    const mp4Path = join(dir, 'clip.mp4');
    const wavPath = join(dir, 'summary.wav');
    await writeFile(mp4Path, TINY_MP4);
    await writeFile(wavPath, TINY_WAV);

    const token = '333444555:AAVideoAudioBridgeToken';
    let bot = makeBot();
    const threadEvents: CoreEvent[] = [];

    const sentMessages: Array<{
      chat_id: number;
      message_thread_id?: number;
      text: string;
    }> = [];

    const sentAv: Array<{
      method: 'sendVideo' | 'sendAudio';
      chat_id: string;
      message_thread_id: string | null;
      supports_streaming: string | null;
      filename: string;
      contentType: string;
      caption: string | null;
    }> = [];

    let updatesServed = false;
    let failVideoOnce = false;

    const mockFetch: TelegramFetch = async (url, init) => {
      const method = methodFromUrl(url);

      if (method === 'getUpdates') {
        if (!updatesServed) {
          updatesServed = true;

          return jsonResponse({
            ok: true,
            result: [
              {
                update_id: 1,
                message: {
                  message_id: 11,
                  message_thread_id: 808,
                  from: {id: 777001, is_bot: false, first_name: 'Owner'},
                  chat: {id: 777001, type: 'private'},
                  text: 'Send the clip and voiceover',
                },
              },
            ],
          });
        }

        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }

      if (method === 'sendMessage') {
        const body = JSON.parse(String(init?.body)) as {
          chat_id: number;
          message_thread_id?: number;
          text: string;
        };

        sentMessages.push(body);

        return jsonResponse({
          ok: true,
          result: {
            message_id: sentMessages.length,
            chat: {id: body.chat_id, type: 'private'},
          },
        });
      }

      if (method === 'sendVideo' || method === 'sendAudio') {
        if (method === 'sendVideo' && failVideoOnce) {
          failVideoOnce = false;

          return jsonResponse(
            {ok: false, error_code: 500, description: 'Upload failed'},
            500,
          );
        }

        const form = init?.body as FormData;
        const field = method === 'sendVideo' ? 'video' : 'audio';
        const file = form.get(field) as File;

        sentAv.push({
          method,
          chat_id: String(form.get('chat_id')),
          message_thread_id: form.get('message_thread_id') as string | null,
          supports_streaming: form.get('supports_streaming') as string | null,
          filename: file.name,
          contentType: file.type,
          caption: form.get('caption') as string | null,
        });

        return jsonResponse({
          ok: true,
          result: {
            message_id: 200 + sentAv.length,
            chat: {id: 777001, type: 'private'},
          },
        });
      }

      return jsonResponse({ok: true, result: true});
    };

    let deliveredResolve!: () => void;
    const delivered = new Promise<void>(resolve => {
      deliveredResolve = resolve;
    });

    let tgSettings: StoredTelegramSettings | undefined = {
      enabled: true,
      botUsername: 'av_loop_bot',
      ownerChatId: 777001,
      ownerUserId: 777001,
      generalBotId: bot.id,
      botTopics: {[bot.id]: 808},
    };

    const bridge = new TelegramBridge({
      token: makeMemoryTokenStore(token),
      getSettings: () => tgSettings,
      updateSettings: updater => {
        tgSettings = updater(tgSettings);

        return tgSettings;
      },
      publicSettings: () => ({
        enabled: Boolean(tgSettings?.enabled),
        hasToken: true,
        status: 'connected',
        ...(tgSettings?.botUsername && {botUsername: tgSettings.botUsername}),
        ...(tgSettings?.ownerUserId !== undefined && {
          ownerUserId: tgSettings.ownerUserId,
        }),
        ...(tgSettings?.ownerChatId !== undefined && {
          ownerChatId: tgSettings.ownerChatId,
        }),
        ...(tgSettings?.generalBotId && {
          generalBotId: tgSettings.generalBotId,
        }),
        ...(tgSettings?.botTopics && {botTopics: tgSettings.botTopics}),
      }),
      allBots: () => [bot],
      getBot: id => (id === bot.id ? bot : undefined),
      botOfThread: tid => (tid === bot.threadId ? bot : undefined),
      setBotShowInTelegram: (_id, show) => {
        bot = {...bot, showInTelegram: show};

        return bot;
      },
      deliver: (_tid, msg) => {
        threadEvents.push(
          {
            type: 'turn.started',
            sessionId: 's1',
            seq: 1,
            text: msg.text,
            at: Date.now(),
          },
          {
            type: 'assistant.delta',
            sessionId: 's1',
            seq: 2,
            text: 'Here is [Demo Clip](clip.mp4) and `summary.wav`.',
          },
          {
            type: 'turn.finished',
            sessionId: 's1',
            seq: 3,
            status: 'completed',
            usage: {inputTokens: 10, outputTokens: 10},
          },
        );

        deliveredResolve();

        return null;
      },
      events: () => threadEvents,
      running: () => false,
      workspaceDirs: () => [{name: 'workspace', path: dir}],
      settingsChanged: () => {},
      botsChanged: () => {},
      client: new TelegramClient({fetch: mockFetch}),
    });

    bridge.start();
    await delivered;
    bridge.onTurnFinished(bot.threadId);
    await flushAsync(80);

    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0]!.message_thread_id, 808);
    assert.equal(sentAv.length, 2);

    assert.equal(sentAv[0]!.method, 'sendVideo');
    assert.equal(sentAv[0]!.chat_id, '777001');
    assert.equal(sentAv[0]!.message_thread_id, '808');
    assert.equal(sentAv[0]!.supports_streaming, 'true');
    assert.equal(sentAv[0]!.filename, 'clip.mp4');
    assert.equal(sentAv[0]!.contentType, 'video/mp4');
    assert.equal(sentAv[0]!.caption, 'Demo Clip');

    assert.equal(sentAv[1]!.method, 'sendAudio');
    assert.equal(sentAv[1]!.chat_id, '777001');
    assert.equal(sentAv[1]!.message_thread_id, '808');
    assert.equal(sentAv[1]!.filename, 'summary.wav');
    assert.equal(sentAv[1]!.contentType, 'audio/wav');

    // Error isolation: a failed sendVideo never blocks text or subsequent sendAudio
    sentMessages.length = 0;
    sentAv.length = 0;
    failVideoOnce = true;

    threadEvents.push(
      {
        type: 'turn.started',
        sessionId: 's1',
        seq: 10,
        text: '[From Telegram] Retry',
      },
      {
        type: 'assistant.delta',
        sessionId: 's1',
        seq: 11,
        text: 'Second send: [Clip](clip.mp4) and [Summary](summary.wav)',
      },
      {
        type: 'turn.finished',
        sessionId: 's1',
        seq: 12,
        status: 'completed',
        usage: {inputTokens: 10, outputTokens: 10},
      },
    );

    bridge.onTurnFinished(bot.threadId);
    await flushAsync(80);

    assert.equal(sentMessages.length, 1);
    assert.equal(sentAv.length, 1);
    assert.equal(sentAv[0]!.method, 'sendAudio');
    assert.equal(sentAv[0]!.filename, 'summary.wav');

    bridge.stop();
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('detectMediaFormat accepts valid .html/.htm documents and rejects spoofed binary bytes', () => {
  const htmlBytes = Buffer.from(
    '<!doctype html><html><body><h1>Interactive Report</h1></body></html>',
    'utf8',
  );

  assert.deepEqual(detectMediaFormat(htmlBytes, '.html'), {
    ext: 'html',
    contentType: 'text/html; charset=utf-8',
    kind: 'document',
  });

  assert.deepEqual(detectMediaFormat(htmlBytes, '.htm'), {
    ext: 'htm',
    contentType: 'text/html; charset=utf-8',
    kind: 'document',
  });

  // Fragment HTML starting with a tag is also valid
  assert.deepEqual(
    detectMediaFormat(Buffer.from('<div><p>Hello</p></div>', 'utf8'), '.html'),
    {
      ext: 'html',
      contentType: 'text/html; charset=utf-8',
      kind: 'document',
    },
  );

  // Binary payload with NUL bytes renamed .html must be rejected
  assert.equal(
    detectMediaFormat(Buffer.from([0x00, 0x01, 0x3c, 0x68, 0x74]), '.html'),
    null,
  );
});

test('extractTelegramTurnMedia resolves show_page dir mode from saved previewsDir and workspaceDirs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tg-show-page-dir-'));
  const workspace = join(root, 'workspace');
  const previewsDir = join(root, 'threads', 't1', 'previews');
  const outside = join(root, 'outside');

  try {
    const pageDir = join(workspace, '.n8n-loop', 'pages', 't1', 'dashboard');
    await mkdir(pageDir, {recursive: true});
    await mkdir(outside, {recursive: true});

    const wsHtml =
      '<!doctype html><html><body>Workspace Dashboard</body></html>';

    const previewHtml =
      '<!doctype html><html><body>Saved Preview Dashboard</body></html>';

    await writeFile(join(pageDir, 'index.html'), wsHtml, 'utf8');
    await writeFile(
      join(outside, 'secret.html'),
      '<html>Secret</html>',
      'utf8',
    );

    const savedCallDir = join(previewsDir, previewKey('call-dir-1'));
    await mkdir(savedCallDir, {recursive: true});
    await writeFile(join(savedCallDir, 'index.html'), previewHtml, 'utf8');

    // 1. Prefers saved previewsDir when available
    const eventsFromPreview: CoreEvent[] = [
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 1,
        callId: 'call-dir-1',
        tool: SHOW_PAGE,
        input: {
          title: 'Weekly Dashboard',
          dir: '.n8n-loop/pages/t1/dashboard',
        },
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 2,
        callId: 'call-dir-1',
        ok: true,
        summary: 'Shown page',
        output: 'Shown page',
      },
    ];

    const fromPreview = await extractTelegramTurnMedia(eventsFromPreview, '', {
      workspaceDirs: [{name: 'workspace', path: workspace}],
      previewsDir,
    });

    assert.equal(fromPreview.length, 1);
    assert.equal(fromPreview[0]!.kind, 'document');
    assert.equal(fromPreview[0]!.filename, 'weekly-dashboard.html');
    assert.equal(fromPreview[0]!.contentType, 'text/html; charset=utf-8');
    assert.equal(fromPreview[0]!.caption, 'Weekly Dashboard');
    assert.equal(
      Buffer.from(fromPreview[0]!.bytes).toString('utf8'),
      previewHtml,
    );

    // Production previews store only a manifest; no live workspace is required.
    await deduplicatePreviewDir(savedCallDir, root);

    for (const workspaceDirs of [[], [{name: 'workspace', path: workspace}]]) {
      const saved = await extractTelegramTurnMedia(eventsFromPreview, '', {
        workspaceDirs,
        previewsDir,
      });

      assert.ok(saved[0]);
      assert.equal(Buffer.from(saved[0].bytes).toString(), previewHtml);
    }

    // 2. Falls back to workspaceDirs when previewsDir doesn't have the callId
    const eventsFromWorkspace: CoreEvent[] = [
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 1,
        callId: 'call-dir-ws',
        tool: SHOW_PAGE,
        input: {
          title: 'Weekly Dashboard',
          dir: '.n8n-loop/pages/t1/dashboard',
        },
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 2,
        callId: 'call-dir-ws',
        ok: true,
        summary: 'Shown page',
        output: 'Shown page',
      },
    ];

    const fromWorkspace = await extractTelegramTurnMedia(
      eventsFromWorkspace,
      '',
      {workspaceDirs: [{name: 'workspace', path: workspace}], previewsDir},
    );

    assert.equal(fromWorkspace.length, 1);
    assert.equal(fromWorkspace[0]!.kind, 'document');
    assert.equal(fromWorkspace[0]!.filename, 'weekly-dashboard.html');
    assert.equal(Buffer.from(fromWorkspace[0]!.bytes).toString('utf8'), wsHtml);

    // 3. Supports explicit multi-page `pages` list and rejects path traversal
    await writeFile(
      join(pageDir, 'option-a.html'),
      '<!doctype html><html><body>Option A</body></html>',
      'utf8',
    );

    await writeFile(
      join(pageDir, 'option-b.html'),
      '<!doctype html><html><body>Option B</body></html>',
      'utf8',
    );

    const multiPageEvents: CoreEvent[] = [
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 1,
        callId: 'call-dir-multi',
        tool: SHOW_PAGE,
        input: {
          title: 'Design Options',
          dir: '.n8n-loop/pages/t1/dashboard',
          pages: [
            {label: 'Option A', file: 'option-a.html'},
            {label: 'Escape', file: '../../../../../outside/secret.html'},
            {label: 'Option B', file: 'option-b.html'},
          ],
        },
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 2,
        callId: 'call-dir-multi',
        ok: true,
        summary: 'Shown pages',
        output: 'Shown pages',
      },
    ];

    const multiItems = await extractTelegramTurnMedia(multiPageEvents, '', {
      workspaceDirs: [{name: 'workspace', path: workspace}],
    });

    assert.equal(multiItems.length, 2);
    assert.equal(multiItems[0]!.filename, 'design-options-option-a.html');
    assert.equal(multiItems[0]!.caption, 'Design Options — Option A');
    assert.equal(multiItems[1]!.filename, 'design-options-option-b.html');
    assert.equal(multiItems[1]!.caption, 'Design Options — Option B');

    // 4. Rejects dir outside workspace
    const outsideEvents: CoreEvent[] = [
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 1,
        callId: 'call-dir-outside',
        tool: SHOW_PAGE,
        input: {
          title: 'Outside',
          dir: outside,
          pages: [{label: 'Secret', file: 'secret.html'}],
        },
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 2,
        callId: 'call-dir-outside',
        ok: true,
        summary: 'Shown',
        output: 'Shown',
      },
    ];

    const outsideItems = await extractTelegramTurnMedia(outsideEvents, '', {
      workspaceDirs: [{name: 'workspace', path: workspace}],
    });

    assert.equal(outsideItems.length, 0);

    // Neither the saved call directory nor its HTML entry may redirect elsewhere.
    const callDir = join(previewsDir, previewKey('call-dir-outside'));
    await writeFile(join(savedCallDir, 'secret.html'), previewHtml);
    await symlink(savedCallDir, callDir, 'dir');
    assert.deepEqual(
      await extractTelegramTurnMedia(outsideEvents, '', {previewsDir}),
      [],
    );

    await rm(callDir);
    await mkdir(callDir);
    await symlink(join(outside, 'secret.html'), join(callDir, 'secret.html'));
    assert.deepEqual(
      await extractTelegramTurnMedia(outsideEvents, '', {previewsDir}),
      [],
    );
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('extractTelegramTurnMedia attaches .html/.htm referenced in reply or written by tool, but skips read_file-only HTML', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tg-html-files-'));

  try {
    const reportHtml =
      '<!doctype html><html><body><h1>Q4 Report</h1></body></html>';

    const notesHtm = '<html><body><p>Notes</p></body></html>';
    const inspectedHtml = '<html><body><p>Inspected only</p></body></html>';

    await writeFile(join(dir, 'report.html'), reportHtml, 'utf8');
    await writeFile(join(dir, 'notes.htm'), notesHtm, 'utf8');
    await writeFile(join(dir, 'inspected.html'), inspectedHtml, 'utf8');

    const turnEvents: CoreEvent[] = [
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 1,
        callId: 'c-read',
        tool: 'read_file',
        input: {path: 'inspected.html'},
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 2,
        callId: 'c-read',
        ok: true,
        summary: 'Read 1 line',
        output: 'Read 1 line',
      },
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 3,
        callId: 'c-write',
        tool: 'write_file',
        input: {path: 'report.html'},
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 4,
        callId: 'c-write',
        ok: true,
        summary: 'Wrote report.html',
        output: 'Wrote report.html',
      },
    ];

    const items = await extractTelegramTurnMedia(
      turnEvents,
      'Here are the files: [Notes](notes.htm)',
      {workspaceDirs: [{name: 'workspace', path: dir}]},
    );

    assert.equal(items.length, 2);
    assert.deepEqual(
      items.map(i => ({
        kind: i.kind,
        filename: i.filename,
        contentType: i.contentType,
      })),
      [
        {
          kind: 'document',
          filename: 'report.html',
          contentType: 'text/html; charset=utf-8',
        },
        {
          kind: 'document',
          filename: 'notes.htm',
          contentType: 'text/html; charset=utf-8',
        },
      ],
    );
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('extractTelegramTurnMedia never scrapes read-only, history, memory, inspection, or edit tools', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'loop-tg-no-scrape-'));

  try {
    await writeFile(join(dir, 'recent-chart.png'), TINY_PNG);
    await writeFile(
      join(dir, 'cutover-runbook.html'),
      '<!doctype html><html><body>Runbook</body></html>',
      'utf8',
    );

    await writeFile(join(dir, 'demo.mp4'), TINY_MP4);
    await writeFile(
      join(dir, 'web.html'),
      '<!doctype html><html><body>App shell</body></html>',
      'utf8',
    );

    const turnStartedAtMs = Date.now() - 500;
    const ignoredTools = [
      'read_history',
      'scratchpad',
      'loop_bots',
      'loop_threads',
      'memory',
      'list_files',
      'search',
      'read_file',
      'edit_file',
      'multi_edit',
      'find_tools',
      'ask_user',
      'message_bot',
      'run_command',
      'unknown_tool',
      'call_tool',
    ];

    const turnEvents: CoreEvent[] = [];
    let seq = 1;

    for (const tool of ignoredTools) {
      const callId = `call-${tool}`;
      turnEvents.push(
        {
          type: 'tool.started',
          sessionId: 's1',
          seq: seq++,
          callId,
          tool,
          input: {
            path: tool.includes('edit') ? 'web.html' : 'recent-chart.png',
            ...(tool === 'call_tool' && {tool: 'write_file'}),
          },
        },
        {
          type: 'tool.finished',
          sessionId: 's1',
          seq: seq++,
          callId,
          ok: true,
          summary: 'Found recent-chart.png, cutover-runbook.html, and demo.mp4',
          output:
            'History mentions recent-chart.png, cutover-runbook.html, and demo.mp4',
        },
      );
    }

    // Editing `web.html` bumps its mtime inside the turn, then citing `web.html` in backticks or git status must not attach it.
    turnEvents.push(
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: seq++,
        callId: 'call-git-status',
        tool: 'run_command',
        input: {command: 'git status --short'},
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: seq++,
        callId: 'call-git-status',
        ok: true,
        summary: 'git status',
        output: ' M web.html',
      },
    );

    const media = await extractTelegramTurnMedia(
      turnEvents,
      'Updated `web.html` after checking history and scratchpad.',
      {
        workspaceDirs: [{name: 'workspace', path: dir}],
        turnStartedAtMs,
      },
    );

    assert.deepEqual(media, []);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('extractTelegramTurnMedia skips stale implicit files while attaching fresh turn outputs and explicit Markdown links', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'loop-tg-freshness-'));

  try {
    await mkdir(join(dir, 'deploy', 'gcp'), {recursive: true});

    const oldChart = join(dir, 'old-chart.png');
    const oldRunbook = join(dir, 'deploy', 'gcp', 'cutover-runbook.html');
    const oldVideo = join(dir, 'old-demo.mp4');
    const explicitOldChart = join(dir, 'linked-old-chart.png');
    const explicitRunbook = join(dir, 'deploy', 'gcp', 'linked-runbook.html');
    const freshScriptPng = join(dir, 'fresh-plot.png');
    const freshWrittenHtml = join(dir, 'fresh-report.html');

    // Distinct valid payloads so sha256 deduplication never masks an assertion.
    const linkedOldPng = Buffer.concat([TINY_PNG, Buffer.from('linked-old')]);
    const freshPng = Buffer.concat([TINY_PNG, Buffer.from('fresh-plot')]);

    await writeFile(oldChart, TINY_PNG);
    await writeFile(
      oldRunbook,
      '<!doctype html><html><body><p>Old Runbook</p></body></html>',
      'utf8',
    );

    await writeFile(oldVideo, TINY_MP4);
    await writeFile(explicitOldChart, linkedOldPng);
    await writeFile(
      explicitRunbook,
      '<!doctype html><html><body><p>Explicit Runbook</p></body></html>',
      'utf8',
    );

    // Backdate pre-existing workspace files by 1 hour.
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    for (const stalePath of [
      oldChart,
      oldRunbook,
      oldVideo,
      explicitOldChart,
      explicitRunbook,
    ]) {
      await utimes(stalePath, oneHourAgo, oneHourAgo);
    }

    const turnStartedAtMs = Date.now();

    // Create fresh artifacts during the turn (`mtimeMs >= turnStartedAtMs`).
    await writeFile(freshScriptPng, freshPng);
    await writeFile(
      freshWrittenHtml,
      '<!doctype html><html><body><h1>Fresh Turn Report</h1></body></html>',
      'utf8',
    );

    const turnEvents: CoreEvent[] = [
      {
        type: 'turn.started',
        sessionId: 's1',
        seq: 1,
        at: turnStartedAtMs,
        text: 'Check status and generate fresh report',
      },
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 2,
        callId: 'c-ls',
        tool: 'run_command',
        input: {command: 'git status && ls'},
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 3,
        callId: 'c-ls',
        ok: true,
        summary: 'listed workspace',
        output: [
          'M deploy/gcp/cutover-runbook.html',
          'old-chart.png',
          'old-demo.mp4',
          'Generated fresh-plot.png',
        ].join('\n'),
      },
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 4,
        callId: 'c-write',
        tool: 'write_file',
        input: {path: 'fresh-report.html'},
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 5,
        callId: 'c-write',
        ok: true,
        summary: 'Wrote fresh-report.html',
        output: 'Wrote fresh-report.html',
      },
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 6,
        callId: 'c-page',
        tool: SHOW_PAGE,
        input: {
          title: 'Live Architecture',
          html: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20"/></svg>',
        },
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 7,
        callId: 'c-page',
        ok: true,
        summary: 'Showed page',
      },
      {
        type: 'tool.started',
        sessionId: 's1',
        seq: 8,
        callId: 'c-view',
        tool: SHOW_VIEW,
        input: {
          title: 'Turn Metrics',
          spec: {
            root: 'stack',
            elements: {
              stack: {type: 'Stack', props: {}, children: ['stats']},
              stats: {
                type: 'Stats',
                props: {items: [{label: 'Fresh', value: '2'}]},
              },
            },
          },
        },
      },
      {
        type: 'tool.finished',
        sessionId: 's1',
        seq: 9,
        callId: 'c-view',
        ok: true,
        summary: 'Showed view',
      },
    ];

    const reply = [
      'Generated fresh-plot.png.',
      'Checked `deploy/gcp/cutover-runbook.html`, `old-chart.png`, and old-demo.mp4.',
      'Code example `![do-not-attach](old-chart.png)` and thread [Worker](loop://thread/t-123) or [Docs](https://example.com/a.png) are ignored.',
      'Explicitly sharing ![Baseline Chart](linked-old-chart.png) and [Cutover Runbook](deploy/gcp/linked-runbook.html).',
    ].join('\n');

    const renderedPng = Buffer.concat([TINY_PNG, Buffer.from('rendered-view')]);
    const renderedPagePng = Buffer.concat([
      TINY_PNG,
      Buffer.from('rendered-page'),
    ]);

    let renderCall = 0;

    const media = await extractTelegramTurnMedia(turnEvents, reply, {
      workspaceDirs: [{name: 'workspace', path: dir}],
      maxItems: 10,
      renderHtmlToPng: async () =>
        renderCall++ === 0 ? renderedPagePng : renderedPng,
    });

    assert.deepEqual(
      media.map(m => ({
        kind: m.kind,
        filename: m.filename,
        caption: m.caption,
      })),
      [
        {
          kind: 'photo',
          filename: 'live-architecture.png',
          caption: 'Live Architecture',
        },
        {
          kind: 'photo',
          filename: 'turn-metrics.png',
          caption: 'Turn Metrics',
        },
        {
          kind: 'document',
          filename: 'fresh-report.html',
          caption: undefined,
        },
        {
          kind: 'photo',
          filename: 'linked-old-chart.png',
          caption: 'Baseline Chart',
        },
        {
          kind: 'document',
          filename: 'linked-runbook.html',
          caption: 'Cutover Runbook',
        },
        {
          kind: 'photo',
          filename: 'fresh-plot.png',
          caption: undefined,
        },
      ],
    );

    // Also verify bare/backticked `.html` citations do not attach even when `turnStartedAtMs` is omitted.
    const withoutTimestamp = await extractTelegramTurnMedia(
      [],
      'Referenced `deploy/gcp/cutover-runbook.html`, fresh-plot.png, and old-demo.mp4 in status text.',
      {workspaceDirs: [{name: 'workspace', path: dir}]},
    );

    assert.deepEqual(withoutTimestamp, []);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
