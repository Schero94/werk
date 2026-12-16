import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
import type {BotInput} from '@n8n-loop/protocol/host-api/bots';

import {Bots} from '../src/bots/bots.ts';
import {
  TELEGRAM_INBOUND_PREFIX,
  TelegramBridge,
} from '../src/bots/telegram-bridge.ts';
import {
  TELEGRAM_MAX_FILE_SIZE_BYTES,
  TelegramApiError,
  TelegramClient,
  type TelegramFetch,
} from '../src/bots/telegram-client.ts';
import {
  createTelegramTranscriber,
  NO_TRANSCRIPTION_PROVIDER_ERROR,
  type TelegramTranscribeInput,
  type TelegramTranscriber,
} from '../src/bots/telegram-transcribe.ts';
import {MemoryDocuments} from '../src/data/memory-storage.ts';
import {KeyCipher} from '../src/key-cipher.ts';
import {SettingsStore} from '../src/stores/settings-store.ts';
import type {OutgoingMessage} from '../src/threads/message-queue.ts';

const BOT_TOKEN = '123456789:AAFakeVoiceSecretToken_xyz987';
const SAMPLE_OGG = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x01]);

const BASE_BOT: BotInput = {
  name: 'Mira',
  job: 'Chief of staff.',
  mcpServers: [],
  policy: 'ask',
  routines: [],
};

const PRESET_PROVIDER_SUMMARIES = [
  {id: 'openai', name: 'OpenAI', adapter: 'openai' as const},
  {id: 'google', name: 'Google AI', adapter: 'google' as const},
  {
    id: 'google-vertex',
    name: 'Google Vertex AI',
    adapter: 'google-vertex' as const,
  },
];

async function makeSettings() {
  const docs = new MemoryDocuments();
  const cipher = new KeyCipher(randomBytes(32));

  return SettingsStore.open({dataDir: '/tmp/test-tg-voice', cipher}, docs);
}

test('TelegramClient getFile and downloadFile enforce 20 MB cap and scrub tokens from errors', async () => {
  const seenUrls: string[] = [];

  const mockFetch: TelegramFetch = async (input, init) => {
    const url = String(input);
    seenUrls.push(url);

    if (url.endsWith('/getFile')) {
      const body = JSON.parse(String(init?.body)) as {file_id: string};

      if (body.file_id === 'file-ok') {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              file_id: 'file-ok',
              file_unique_id: 'uniq-ok',
              file_size: SAMPLE_OGG.byteLength,
              file_path: 'voice/file_1.oga',
            },
          }),
          {status: 200},
        );
      }

      if (body.file_id === 'file-net-err') {
        throw new Error(
          `connect ECONNREFUSED https://api.telegram.org/bot${BOT_TOKEN}/getFile`,
        );
      }
    }

    if (url.includes('/file/bot') && url.endsWith('/voice/file_1.oga')) {
      return new Response(SAMPLE_OGG, {
        status: 200,
        headers: {'content-length': String(SAMPLE_OGG.byteLength)},
      });
    }

    if (
      url.includes('/file/bot') &&
      url.endsWith('/voice/too_big_header.oga')
    ) {
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {'content-length': String(TELEGRAM_MAX_FILE_SIZE_BYTES + 1)},
      });
    }

    if (
      url.includes('/file/bot') &&
      url.endsWith('/voice/too_big_stream.oga')
    ) {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(TELEGRAM_MAX_FILE_SIZE_BYTES));
          controller.enqueue(new Uint8Array(1));
          controller.close();
        },
      });

      return new Response(stream, {status: 200});
    }

    if (url.includes('/file/bot') && url.endsWith('/voice/net_err.oga')) {
      throw new Error(
        `socket hang up on https://api.telegram.org/file/bot${encodeURIComponent(BOT_TOKEN)}/voice/net_err.oga`,
      );
    }

    return new Response('Not found', {status: 404});
  };

  const client = new TelegramClient({fetch: mockFetch});

  const file = await client.getFile(BOT_TOKEN, 'file-ok');
  assert.equal(file.file_path, 'voice/file_1.oga');

  const bytes = await client.downloadFile(BOT_TOKEN, file.file_path!);
  assert.deepEqual(bytes, SAMPLE_OGG);
  assert.ok(seenUrls.some(u => u.includes('/file/bot')));

  await assert.rejects(
    () => client.downloadFile(BOT_TOKEN, 'voice/too_big_header.oga'),
    err =>
      err instanceof TelegramApiError && /20 MB size limit/i.test(err.message),
  );

  await assert.rejects(
    () => client.downloadFile(BOT_TOKEN, 'voice/too_big_stream.oga'),
    err =>
      err instanceof TelegramApiError && /20 MB size limit/i.test(err.message),
  );

  await assert.rejects(
    () => client.getFile(BOT_TOKEN, 'file-net-err'),
    err => {
      assert.ok(err instanceof TelegramApiError);
      assert.ok(!err.message.includes(BOT_TOKEN));
      assert.ok(!err.message.includes('AAFakeVoiceSecretToken'));

      return true;
    },
  );

  await assert.rejects(
    () => client.downloadFile(BOT_TOKEN, 'voice/net_err.oga'),
    err => {
      assert.ok(err instanceof TelegramApiError);
      assert.ok(!err.message.includes(BOT_TOKEN));
      assert.ok(!err.message.includes(encodeURIComponent(BOT_TOKEN)));
      assert.ok(!err.message.includes('AAFakeVoiceSecretToken'));

      return true;
    },
  );
});

test('createTelegramTranscriber uses OpenAI multipart endpoint with gpt-4o-mini-transcribe and falls back to whisper-1', async () => {
  const settings = await makeSettings();
  settings.addCredential(
    {
      name: 'OpenAI',
      providerId: 'openai',
      apiKey: 'sk-test-openai-secret-1234567890',
      baseURL: 'https://openai.example.test/v1/',
    },
    PRESET_PROVIDER_SUMMARIES,
  );

  const requests: {
    url: string;
    auth: string | null;
    model: string | null;
    fileName: string | null;
    fileType: string | null;
    fileBytes: Uint8Array;
  }[] = [];

  let deadline: AbortSignal | undefined;

  const mockFetch: typeof fetch = async (input, init) => {
    assert.ok(init?.signal);
    deadline ??= init.signal;
    assert.equal(init.signal, deadline);

    const form = init?.body as FormData;
    const file = form.get('file') as File;
    const model = String(form.get('model'));

    requests.push({
      url: String(input),
      auth: new Headers(init?.headers).get('authorization'),
      model,
      fileName: file.name,
      fileType: file.type,
      fileBytes: new Uint8Array(await file.arrayBuffer()),
    });

    if (model === 'gpt-4o-mini-transcribe') {
      return new Response(
        JSON.stringify({error: {message: 'model not found'}}),
        {status: 404, headers: {'content-type': 'application/json'}},
      );
    }

    return new Response(JSON.stringify({text: '  Deploy after lunch.  '}), {
      status: 200,
      headers: {'content-type': 'application/json'},
    });
  };

  const transcribe = createTelegramTranscriber({
    settings,
    env: {},
    fetch: mockFetch,
  });

  const transcript = await transcribe({
    audio: SAMPLE_OGG,
    mimeType: 'audio/ogg; codecs=opus',
  });

  assert.equal(transcript, 'Deploy after lunch.');
  assert.equal(requests.length, 2);
  assert.equal(
    requests[0]?.url,
    'https://openai.example.test/v1/audio/transcriptions',
  );

  assert.equal(requests[0]?.auth, 'Bearer sk-test-openai-secret-1234567890');
  assert.equal(requests[0]?.model, 'gpt-4o-mini-transcribe');
  assert.equal(requests[0]?.fileName, 'voice.ogg');
  assert.equal(requests[0]?.fileType, 'audio/ogg');
  assert.deepEqual(requests[0]?.fileBytes, SAMPLE_OGG);
  assert.equal(requests[1]?.model, 'whisper-1');
});

test('createTelegramTranscriber uses Google AI Gemini inlineData when OpenAI is not configured', async () => {
  const settings = await makeSettings();
  settings.addCredential(
    {
      name: 'Google AI',
      providerId: 'google',
      apiKey: 'AIzaTestGoogleSecretKey12345678',
    },
    PRESET_PROVIDER_SUMMARIES,
  );

  let capturedUrl = '';
  let capturedApiKey: string | null = null;
  let capturedBody: Record<string, unknown> | undefined;

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedApiKey = new Headers(init?.headers).get('x-goog-api-key');
    capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;

    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{text: 'Check the staging logs.'}],
            },
            finishReason: 'STOP',
          },
        ],
      }),
      {status: 200, headers: {'content-type': 'application/json'}},
    );
  };

  const transcribe = createTelegramTranscriber({
    settings,
    env: {},
    fetch: mockFetch,
  });

  const transcript = await transcribe({
    audio: SAMPLE_OGG,
    mimeType: 'audio/ogg; codecs=opus',
  });

  assert.equal(transcript, 'Check the staging logs.');
  assert.match(capturedUrl, /generativelanguage\.googleapis\.com/);
  assert.equal(capturedApiKey, 'AIzaTestGoogleSecretKey12345678');

  const contents = capturedBody?.contents as Array<{
    parts: Array<{
      text?: string;
      inlineData?: {mimeType: string; data: string};
    }>;
  }>;

  const parts = contents?.[0]?.parts ?? [];
  const audioPart = parts.find(p => p.inlineData);
  const textPart = parts.find(p => p.text);

  assert.ok(audioPart?.inlineData);
  assert.equal(audioPart.inlineData.mimeType, 'audio/ogg');
  assert.equal(
    audioPart.inlineData.data,
    Buffer.from(SAMPLE_OGG).toString('base64'),
  );

  assert.match(textPart?.text ?? '', /verbatim/i);

  const fromEnv = createTelegramTranscriber({
    settings: await makeSettings(),
    env: {
      GOOGLE_GENERATIVE_AI_API_KEY: '   ',
      GEMINI_API_KEY: '  gemini-key  ',
      GOOGLE_API_KEY: 'last-resort',
    },
    fetch: mockFetch,
  });

  await fromEnv({audio: SAMPLE_OGG, mimeType: 'audio/ogg'});
  assert.equal(capturedApiKey, 'gemini-key');
});

test('createTelegramTranscriber uses Google Vertex ADC OAuth token and inlineData', async () => {
  const settings = await makeSettings();
  settings.addCredential(
    {
      name: 'Vertex ADC',
      providerId: 'google-vertex',
      project: 'my-gcp-project',
      location: 'us-central1',
    },
    PRESET_PROVIDER_SUMMARIES,
  );

  let capturedUrl = '';
  let capturedAuth: string | null = null;
  let capturedBody: Record<string, unknown> | undefined;

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedAuth = new Headers(init?.headers).get('authorization');
    capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;

    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{text: 'Ship the hotfix today.'}],
            },
            finishReason: 'STOP',
          },
        ],
      }),
      {status: 200, headers: {'content-type': 'application/json'}},
    );
  };

  const transcribe = createTelegramTranscriber({
    settings,
    env: {},
    fetch: mockFetch,
    vertexAccessToken: async () => 'ya29.fake-vertex-adc-token',
  });

  const transcript = await transcribe({
    audio: SAMPLE_OGG,
    mimeType: 'audio/ogg',
  });

  assert.equal(transcript, 'Ship the hotfix today.');
  assert.match(
    capturedUrl,
    /us-central1-aiplatform\.googleapis\.com.*projects\/my-gcp-project\/locations\/us-central1/,
  );

  assert.equal(capturedAuth, 'Bearer ya29.fake-vertex-adc-token');

  const contents = capturedBody?.contents as Array<{
    parts: Array<{inlineData?: {mimeType: string; data: string}}>;
  }>;

  const audioPart = contents?.[0]?.parts.find(p => p.inlineData);

  assert.equal(audioPart?.inlineData?.mimeType, 'audio/ogg');
  assert.equal(
    audioPart?.inlineData?.data,
    Buffer.from(SAMPLE_OGG).toString('base64'),
  );
});

test('createTelegramTranscriber prefers OpenAI over Google and errors cleanly when none is configured', async () => {
  const settings = await makeSettings();
  const emptyTranscribe = createTelegramTranscriber({settings, env: {}});

  await assert.rejects(
    () => emptyTranscribe({audio: SAMPLE_OGG, mimeType: 'audio/ogg'}),
    err =>
      err instanceof Error && err.message === NO_TRANSCRIPTION_PROVIDER_ERROR,
  );

  // Add Google first, then OpenAI -> OpenAI must still be preferred.
  settings.addCredential(
    {
      name: 'Google AI',
      providerId: 'google',
      apiKey: 'AIzaTestGoogleSecretKey99999999',
    },
    PRESET_PROVIDER_SUMMARIES,
  );

  settings.addCredential(
    {
      name: 'OpenAI',
      providerId: 'openai',
      apiKey: 'sk-test-openai-preferred-123456',
    },
    PRESET_PROVIDER_SUMMARIES,
  );

  const hitUrls: string[] = [];
  const transcribe = createTelegramTranscriber({
    settings,
    env: {},
    fetch: async input => {
      hitUrls.push(String(input));

      return new Response(JSON.stringify({text: 'OpenAI won.'}), {
        status: 200,
        headers: {'content-type': 'application/json'},
      });
    },
  });

  const result = await transcribe({audio: SAMPLE_OGG, mimeType: 'audio/ogg'});
  assert.equal(result, 'OpenAI won.');
  assert.equal(hitUrls.length, 1);
  assert.match(hitUrls[0]!, /api\.openai\.com\/v1\/audio\/transcriptions/);
});

async function makeVoiceBridgeHarness(options?: {
  transcribe?: TelegramTranscriber;
  fileBytes?: Uint8Array;
  getFileFails?: boolean;
}) {
  const docs = new MemoryDocuments();
  const cipher = new KeyCipher(randomBytes(32));
  const settings = await SettingsStore.open(
    {dataDir: '/tmp/test-tg-bridge', cipher},
    docs,
  );

  const delivered: {threadId: string; message: OutgoingMessage}[] = [];
  const calls: {method: string; body?: Record<string, unknown>}[] = [];
  const fileBytes = options?.fileBytes ?? SAMPLE_OGG;

  const mockFetch: TelegramFetch = async (input, init) => {
    const url = String(input);

    if (url.includes('/file/bot')) {
      calls.push({method: 'downloadFile'});

      return new Response(fileBytes, {
        status: 200,
        headers: {'content-length': String(fileBytes.byteLength)},
      });
    }

    const method = url.split('/').pop() ?? '';
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : undefined;

    calls.push({method, ...(body && {body})});

    if (method === 'getMe') {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            id: 999000,
            is_bot: true,
            first_name: 'Mira Bot',
            username: 'mira_loop_bot',
          },
        }),
        {status: 200},
      );
    }

    if (method === 'getUpdates') {
      await new Promise<void>((_, reject) => {
        if (init?.signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));

          return;
        }

        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          {once: true},
        );
      });

      return new Response(JSON.stringify({ok: true, result: []}), {
        status: 200,
      });
    }

    if (method === 'getFile') {
      if (options?.getFileFails) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description: `Bad Request: invalid file on bot${BOT_TOKEN}`,
          }),
          {status: 400},
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            file_id: String(body?.file_id ?? 'voice-1'),
            file_unique_id: 'uniq-1',
            file_size: fileBytes.byteLength,
            file_path: 'voice/msg.oga',
          },
        }),
        {status: 200},
      );
    }

    if (method === 'createForumTopic') {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_thread_id: 201,
            name: String(body?.name ?? 'Topic'),
            icon_color: 7322096,
          },
        }),
        {status: 200},
      );
    }

    if (method === 'sendChatAction') {
      return new Response(JSON.stringify({ok: true, result: true}), {
        status: 200,
      });
    }

    if (method === 'sendMessage') {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: calls.length,
            chat: {id: body?.chat_id, type: 'private'},
            date: 1700000000,
            text: body?.text,
          },
        }),
        {status: 200},
      );
    }

    return new Response(
      JSON.stringify({ok: false, error_code: 404, description: 'Not found'}),
      {status: 404},
    );
  };

  const bots = await Bots.open({
    documents: docs,
    makePlace: ({id}) => ({projectId: `proj-${id}`, threadId: `thread-${id}`}),
    syncPlace: () => {},
    removePlace: () => {},
    busy: () => false,
    send: (threadId, message) => {
      delivered.push({threadId, message});
    },
    post: (threadId, message) => {
      delivered.push({threadId, message});
    },
    events: (): readonly CoreEvent[] => [],
    thread: () => ({title: 'Mira'}),
    changed: () => {},
  });

  const bot = bots.save(null, BASE_BOT);

  const bridge = new TelegramBridge({
    token: settings.telegramToken,
    getSettings: () => settings.telegram,
    updateSettings: updater => settings.updateTelegram(updater),
    publicSettings: () => settings.publicTelegram(),
    allBots: () => bots.all(),
    getBot: id => bots.get(id),
    botOfThread: tid => bots.ofThread(tid),
    setBotShowInTelegram: (id, show) => bots.setShowInTelegram(id, show),
    deliver: (tid, msg) => bots.deliver(tid, msg),
    events: () => [],
    running: () => false,
    settingsChanged: () => {},
    botsChanged: () => {},
    client: new TelegramClient({fetch: mockFetch}),
    transcribe: options?.transcribe,
    typingIntervalMs: 60_000,
  });

  settings.setTelegramStatusProvider(() => bridge.liveStatus());

  return {bot, bots, settings, bridge, calls, delivered};
}

test('TelegramBridge ignores voice messages from unpaired chats, non-owners, and groups', async () => {
  let transcribeCalls = 0;
  const h = await makeVoiceBridgeHarness({
    transcribe: async () => {
      transcribeCalls += 1;

      return 'Should not happen';
    },
  });

  try {
    // Unpaired bot: voice message must be ignored completely.
    await h.bridge.connect({token: BOT_TOKEN});
    await h.bridge.setGeneralBot(h.bot.id);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: 777, type: 'private'},
        date: 1700000001,
        voice: {
          file_id: 'v-unpaired',
          file_unique_id: 'vu-1',
          duration: 3,
          mime_type: 'audio/ogg',
        },
      },
    });

    assert.equal(transcribeCalls, 0);
    assert.equal(h.delivered.length, 0);
    assert.equal(h.calls.filter(c => c.method === 'getFile').length, 0);
    assert.equal(h.calls.filter(c => c.method === 'sendMessage').length, 0);

    // Pair with owner 777.
    h.bridge.setOwner(777);

    // Non-owner DM voice message -> ignored.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 2,
      message: {
        message_id: 11,
        from: {id: 888, is_bot: false, first_name: 'Mallory'},
        chat: {id: 888, type: 'private'},
        date: 1700000002,
        voice: {
          file_id: 'v-stranger',
          file_unique_id: 'vu-2',
          duration: 2,
        },
      },
    });

    // Group chat voice message from owner -> ignored.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 3,
      message: {
        message_id: 12,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: -100123, type: 'group', title: 'Team'},
        date: 1700000003,
        voice: {
          file_id: 'v-group',
          file_unique_id: 'vu-3',
          duration: 2,
        },
      },
    });

    assert.equal(transcribeCalls, 0);
    assert.equal(h.delivered.length, 0);
    assert.equal(h.calls.filter(c => c.method === 'getFile').length, 0);
    assert.equal(h.calls.filter(c => c.method === 'sendMessage').length, 0);
  } finally {
    h.bridge.stop();
  }
});

test('TelegramBridge transcribes paired voice and audio messages with captions, sends typing, and does not echo transcript', async () => {
  const receivedInputs: TelegramTranscribeInput[] = [];
  const h = await makeVoiceBridgeHarness({
    transcribe: async input => {
      receivedInputs.push(input);

      return input.fileName === 'note.mp3'
        ? 'Quarterly numbers look solid.'
        : 'Remind me to review PR 62.';
    },
  });

  try {
    const sales = h.bots.save(null, {
      ...BASE_BOT,
      name: 'Sales',
      showInTelegram: true,
    });

    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(h.bot.id);
    await new Promise(r => setTimeout(r, 20));

    const salesTopicId = h.settings.telegram?.botTopics?.[sales.id];
    assert.ok(salesTopicId !== undefined);

    // 1. Voice message without caption in General.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 10,
      message: {
        message_id: 41,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: 777, type: 'private'},
        date: 1700000010,
        voice: {
          file_id: 'voice-41',
          file_unique_id: 'uniq-41',
          duration: 5,
          mime_type: 'audio/ogg',
          file_size: SAMPLE_OGG.byteLength,
        },
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.equal(
      h.delivered[0]?.message.text,
      `${TELEGRAM_INBOUND_PREFIX} [Voice message] Remind me to review PR 62.`,
    );

    assert.equal(receivedInputs[0]?.mimeType, 'audio/ogg');
    assert.deepEqual(receivedInputs[0]?.audio, SAMPLE_OGG);

    // Typing action was sent, and NO transcript echo was sent to Telegram.
    assert.ok(
      h.calls.some(
        c => c.method === 'sendChatAction' && c.body?.action === 'typing',
      ),
    );

    assert.equal(h.calls.filter(c => c.method === 'sendMessage').length, 0);

    // 2. Audio message with caption in a per-bot topic routes to that bot.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 11,
      message: {
        message_id: 42,
        message_thread_id: salesTopicId,
        is_topic_message: true,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: 777, type: 'private'},
        date: 1700000011,
        audio: {
          file_id: 'audio-42',
          file_unique_id: 'uniq-42',
          duration: 12,
          mime_type: 'audio/mpeg',
          file_name: 'note.mp3',
        },
        caption: 'Summarize for Friday standup',
      },
    });

    assert.equal(h.delivered.length, 2);
    assert.equal(h.delivered[1]?.threadId, sales.threadId);
    assert.equal(
      h.delivered[1]?.message.text,
      `${TELEGRAM_INBOUND_PREFIX} [Voice message] Quarterly numbers look solid.\n\nCaption: Summarize for Friday standup`,
    );

    assert.equal(receivedInputs[1]?.fileName, 'note.mp3');
    assert.equal(h.calls.filter(c => c.method === 'sendMessage').length, 0);
  } finally {
    h.bridge.stop();
  }
});

test('stopping the bridge aborts OpenAI without delivering a stale caption or error', async () => {
  let markStarted!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>(resolve => {
    markStarted = resolve;
  });

  const transcribe = createTelegramTranscriber({
    settings: await makeSettings(),
    env: {OPENAI_API_KEY: 'test-key'},
    fetch: async (_, init) => {
      const signal = init?.signal;
      assert.ok(signal);
      markStarted(signal);

      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      });
    },
  });

  const h = await makeVoiceBridgeHarness({transcribe});

  try {
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(h.bot.id);
    const update = h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 19,
      message: {
        message_id: 50,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: 777, type: 'private'},
        date: 1700000019,
        voice: {file_id: 'v', file_unique_id: 'u', duration: 1},
        caption: 'Do not forward after shutdown',
      },
    });

    const signal = await Promise.race([
      started,
      update.then(() => assert.fail('Expected transcription to start')),
    ]);

    h.bridge.stop();
    assert.ok(signal.aborted);
    await update;
    assert.equal(h.delivered.length, 0);
    assert.ok(!h.calls.some(c => c.method === 'sendMessage'));
  } finally {
    h.bridge.stop();
  }
});

test('TelegramBridge replies with a sanitized error in Telegram when transcription or download fails', async () => {
  // 1. Transcription provider throws an error.
  const h1 = await makeVoiceBridgeHarness({
    transcribe: async () => {
      throw new Error(NO_TRANSCRIPTION_PROVIDER_ERROR);
    },
  });

  try {
    await h1.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h1.bridge.setGeneralBot(h1.bot.id);

    await h1.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 20,
      message: {
        message_id: 51,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: 777, type: 'private'},
        date: 1700000020,
        voice: {
          file_id: 'voice-51',
          file_unique_id: 'uniq-51',
          duration: 4,
        },
      },
    });

    assert.equal(h1.delivered.length, 0);
    const sent1 = h1.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent1.length, 1);
    assert.match(
      String(sent1[0]?.body?.text),
      /OpenAI or Google \/ Vertex AI provider/,
    );
  } finally {
    h1.bridge.stop();
  }

  // 2. Empty transcript replies with no-speech message.
  const h2 = await makeVoiceBridgeHarness({
    transcribe: async () => '   ',
  });

  try {
    await h2.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h2.bridge.setGeneralBot(h2.bot.id);

    await h2.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 21,
      message: {
        message_id: 52,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: 777, type: 'private'},
        date: 1700000021,
        caption: 'Please follow up',
        voice: {
          file_id: 'voice-52',
          file_unique_id: 'uniq-52',
          duration: 1,
        },
      },
    });

    assert.equal(h2.delivered.length, 1);
    assert.equal(
      h2.delivered[0]?.message.text,
      `${TELEGRAM_INBOUND_PREFIX} Please follow up\n\n[Voice message could not be transcribed]`,
    );

    const sent2 = h2.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent2.length, 1);
    assert.match(String(sent2[0]?.body?.text), /no speech was detected/i);
  } finally {
    h2.bridge.stop();
  }

  // 3. Telegram getFile error has token scrubbed before replying to Telegram.
  const h3 = await makeVoiceBridgeHarness({
    getFileFails: true,
    transcribe: async () => 'unreachable',
  });

  try {
    await h3.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h3.bridge.setGeneralBot(h3.bot.id);

    await h3.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 22,
      message: {
        message_id: 53,
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        chat: {id: 777, type: 'private'},
        date: 1700000022,
        voice: {
          file_id: 'voice-53',
          file_unique_id: 'uniq-53',
          duration: 3,
        },
      },
    });

    assert.equal(h3.delivered.length, 0);
    const sent3 = h3.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent3.length, 1);
    const replyText = String(sent3[0]?.body?.text);
    assert.match(replyText, /Couldn't transcribe voice message/i);
    assert.ok(!replyText.includes(BOT_TOKEN));
    assert.ok(!replyText.includes('AAFakeVoiceSecretToken'));
  } finally {
    h3.bridge.stop();
  }
});
