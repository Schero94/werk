import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import type {
  Attachment,
  ClientMsg,
  CoreEvent,
  MessageIntent,
} from '@n8n-loop/protocol';
import {
  type BotInput,
  DEFAULT_TELEGRAM_MESSAGING_PROMPT,
} from '@n8n-loop/protocol/host-api/bots';

import {botContext} from '../src/bots/bot-guidance.ts';
import {Bots} from '../src/bots/bots.ts';
import {
  TELEGRAM_INBOUND_PREFIX,
  TelegramBridge,
} from '../src/bots/telegram-bridge.ts';
import {
  chunkTelegramMessage,
  sanitizeTelegramError,
  TelegramApiError,
  TelegramClient,
  type TelegramFetch,
  type TelegramUpdate,
} from '../src/bots/telegram-client.ts';
import {
  chunkTelegramHtml,
  extractTelegramLinkButtons,
  markdownToTelegramHtml,
} from '../src/bots/telegram-format.ts';
import {MemoryDocuments} from '../src/data/memory-storage.ts';
import type {ImageCodec} from '../src/env.ts';
import {KeyCipher} from '../src/key-cipher.ts';
import {SettingsStore} from '../src/stores/settings-store.ts';
import {saveAttachment} from '../src/threads/attachments.ts';
import type {OutgoingMessage} from '../src/threads/message-queue.ts';

const BOT_TOKEN = '123456789:AAFakeSecretTokenForTesting_xyz123';

const BASE_BOT: BotInput = {
  name: 'Chief of Staff',
  job: 'Coordinates work across bots and threads.',
  mcpServers: [],
  policy: 'ask',
  routines: [],
};

interface RecordedCall {
  method: string;
  body?: Record<string, unknown>;
}

function makeMockTelegram(options?: {
  botUsername?: string;
  getMeError?: {status: number; description: string};
  topicsSupported?: boolean;
  onCreateForumTopic?: (body: Record<string, unknown>) => {
    status: number;
    body: Record<string, unknown>;
  };
  onEditForumTopic?: (body: Record<string, unknown>) => {
    status: number;
    body: Record<string, unknown>;
  };
  getUpdatesHandler?: (
    body: Record<string, unknown>,
    signal?: AbortSignal | null,
  ) => Promise<TelegramUpdate[]> | TelegramUpdate[];
  onSendMessage?: (body: Record<string, unknown>) =>
    | Promise<{
        status: number;
        body: Record<string, unknown>;
      }>
    | {
        status: number;
        body: Record<string, unknown>;
      };
  onGetFile?: (body: Record<string, unknown>) => {
    status: number;
    body: Record<string, unknown>;
  };
  onDownloadFile?: (filePath: string) => {
    status: number;
    body: Uint8Array | string;
  };
}) {
  const calls: RecordedCall[] = [];
  let nextTopicId = 100;
  let nextMsgId = 500;

  const mockFetch: TelegramFetch = async (input, init) => {
    const url = String(input);

    const fileMatch = /\/file\/bot[^/]+\/(.+)$/.exec(url);

    if (fileMatch) {
      const filePath = fileMatch[1]!;
      calls.push({method: 'downloadFile', body: {file_path: filePath}});

      if (options?.onDownloadFile) {
        const res = options.onDownloadFile(filePath);
        const payload =
          typeof res.body === 'string'
            ? res.body
            : new Uint8Array(res.body).buffer;

        return new Response(payload, {status: res.status});
      }

      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer, {
        status: 200,
      });
    }

    const method = url.split('/').pop() ?? '';
    let body: Record<string, unknown> | undefined;

    if (init?.body instanceof FormData) {
      body = {};

      for (const [key, val] of init.body.entries()) {
        if (val instanceof Blob) {
          body[key] = (val as File).name ?? 'blob';
        } else {
          body[key] = String(val);
        }
      }
    } else if (init?.body) {
      body = JSON.parse(String(init.body)) as Record<string, unknown>;
    }

    calls.push({method, ...(body && {body})});

    if (method === 'getMe') {
      if (options?.getMeError) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: options.getMeError.status,
            description: options.getMeError.description,
          }),
          {status: options.getMeError.status},
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            id: 999000,
            is_bot: true,
            first_name: 'Loop Bot',
            username: options?.botUsername ?? 'loop_shared_bot',
          },
        }),
        {status: 200},
      );
    }

    if (method === 'getUpdates') {
      if (options?.getUpdatesHandler) {
        const result = await options.getUpdatesHandler(
          body ?? {},
          init?.signal,
        );

        return new Response(JSON.stringify({ok: true, result}), {status: 200});
      }

      // Park until aborted so background polling does not spin during unit tests.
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

    if (method === 'createForumTopic') {
      if (options?.onCreateForumTopic) {
        const res = options.onCreateForumTopic(body ?? {});

        return new Response(JSON.stringify(res.body), {status: res.status});
      }

      if (options?.topicsSupported === false) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description: 'Bad Request: chat is not a forum',
          }),
          {status: 400},
        );
      }

      const id = nextTopicId++;

      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_thread_id: id,
            name: String(body?.name ?? 'Topic'),
            icon_color: 7322096,
          },
        }),
        {status: 200},
      );
    }

    if (method === 'editForumTopic') {
      if (options?.onEditForumTopic) {
        const res = options.onEditForumTopic(body ?? {});

        return new Response(JSON.stringify(res.body), {status: res.status});
      }

      return new Response(JSON.stringify({ok: true, result: true}), {
        status: 200,
      });
    }

    if (method === 'sendMessage') {
      if (options?.onSendMessage) {
        const res = await options.onSendMessage(body ?? {});

        return new Response(JSON.stringify(res.body), {status: res.status});
      }

      const messageId = nextMsgId++;

      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: messageId,
            date: Math.floor(Date.now() / 1000),
            chat: {id: Number(body?.chat_id ?? 42), type: 'private'},
            ...(body?.message_thread_id !== undefined && {
              message_thread_id: Number(body.message_thread_id),
            }),
            text: String(body?.text ?? ''),
          },
        }),
        {status: 200},
      );
    }

    if (method === 'getFile') {
      if (options?.onGetFile) {
        const res = options.onGetFile(body ?? {});

        return new Response(JSON.stringify(res.body), {status: res.status});
      }

      const fileId = String(body?.file_id ?? 'file_1');

      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            file_id: fileId,
            file_unique_id: `uniq-${fileId}`,
            file_size: 1024,
            file_path: `photos/${fileId}.jpg`,
          },
        }),
        {status: 200},
      );
    }

    if (
      method === 'editMessageText' ||
      method === 'sendChatAction' ||
      method === 'answerCallbackQuery' ||
      method === 'deleteWebhook'
    ) {
      return new Response(JSON.stringify({ok: true, result: true}), {
        status: 200,
      });
    }

    if (
      method === 'sendPhoto' ||
      method === 'sendDocument' ||
      method === 'sendVideo' ||
      method === 'sendAudio'
    ) {
      const messageId = nextMsgId++;

      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: messageId,
            date: Math.floor(Date.now() / 1000),
            chat: {id: Number(body?.chat_id ?? 42), type: 'private'},
          },
        }),
        {status: 200},
      );
    }

    return new Response(JSON.stringify({ok: true, result: true}), {
      status: 200,
    });
  };

  return {calls, mockFetch};
}

async function makeHarness(
  mockOptions?: Parameters<typeof makeMockTelegram>[0],
  bridgeOptions?: {
    typingIntervalMs?: number;
    now?: () => number;
    workspaceDirs?: (
      threadId: string,
    ) => readonly {name: string; path: string}[];
    saveAttachment?: (
      threadId: string,
      input: {name: string; mediaType: string; data: Uint8Array<ArrayBuffer>},
    ) => Promise<Attachment>;
  },
) {
  const documents = new MemoryDocuments();
  const cipher = new KeyCipher(randomBytes(32));
  const settings = await SettingsStore.open(
    {dataDir: '/tmp/n8n-loop-telegram-test', cipher},
    documents,
  );

  const {calls, mockFetch} = makeMockTelegram(mockOptions);
  const client = new TelegramClient({fetch: mockFetch});

  const delivered: Array<{threadId: string; message: OutgoingMessage}> = [];
  const savedAttachments: Array<{
    threadId: string;
    name: string;
    mediaType: string;
    data: Uint8Array;
  }> = [];

  const approvalResponses: Array<{threadId: string; msg: ClientMsg}> = [];
  const threadEvents = new Map<string, CoreEvent[]>();
  const runningThreads = new Set<string>();
  const childThreads = new Map<string, {botId: string; title: string}>();
  let settingsChangeCount = 0;
  let botsChangeCount = 0;
  let seq = 1;

  const bridgeRef: {current?: TelegramBridge} = {};

  const bots = await Bots.open({
    documents,
    makePlace: ({id}) => ({
      projectId: `proj-${id}`,
      threadId: `thread-${id}`,
    }),
    syncPlace: (bot, previous) => {
      void bridgeRef.current?.onBotUpdated(bot, previous?.name);
    },
    onBotCreated: bot => {
      if (bot.showInTelegram) void bridgeRef.current?.onBotUpdated(bot);
    },
    removePlace: bot => {
      bridgeRef.current?.removeBot(bot.id);
    },
    busy: threadId => runningThreads.has(threadId),
    send: (threadId, message) => {
      delivered.push({threadId, message});
    },
    post: (threadId, message) => {
      if (message.intent?.kind === 'bot') {
        const target = bots.ofThread(threadId);
        if (target)
          bridgeRef.current?.recordBotDelegation(
            message.intent.fromId,
            target.id,
          );
      }

      delivered.push({threadId, message});
    },
    events: threadId => threadEvents.get(threadId) ?? [],
    thread: threadId => {
      const child = childThreads.get(threadId);
      if (child) return {title: child.title};

      return undefined;
    },
    changed: () => {
      botsChangeCount++;
    },
  });

  const bridge = new TelegramBridge({
    token: settings.telegramToken,
    getSettings: () => settings.telegram,
    updateSettings: updater => settings.updateTelegram(updater),
    publicSettings: () => settings.publicTelegram(),
    allBots: () => bots.all(),
    getBot: id => bots.get(id),
    botOfThread: threadId => bots.ofThread(threadId),
    setBotShowInTelegram: (botId, show) => bots.setShowInTelegram(botId, show),
    threadOwner: threadId => {
      const direct = bots.ofThread(threadId);
      if (direct) return {bot: direct};
      const child = childThreads.get(threadId);

      if (child) {
        const bot = bots.get(child.botId);
        if (bot) return {bot, threadTitle: child.title};
      }

      return undefined;
    },
    respondApproval: async (threadId, msg) => {
      approvalResponses.push({threadId, msg});
    },
    deliver: (threadId, message) => {
      delivered.push({threadId, message});

      return runningThreads.has(threadId) ? 'queued-id' : null;
    },
    saveAttachment:
      bridgeOptions?.saveAttachment ??
      (async (threadId, input) => {
        savedAttachments.push({threadId, ...input});

        return {
          id: `att-${savedAttachments.length}`,
          name: input.name,
          mediaType: input.mediaType,
          size: input.data.byteLength,
        };
      }),
    events: threadId => threadEvents.get(threadId) ?? [],
    running: threadId => runningThreads.has(threadId),
    settingsChanged: () => {
      settingsChangeCount++;
    },
    botsChanged: () => {
      botsChangeCount++;
    },
    client,
    ...(bridgeOptions?.now && {now: bridgeOptions.now}),
    ...(bridgeOptions?.workspaceDirs && {
      workspaceDirs: bridgeOptions.workspaceDirs,
    }),
    ...(bridgeOptions?.typingIntervalMs !== undefined && {
      typingIntervalMs: bridgeOptions.typingIntervalMs,
    }),
  });

  bridgeRef.current = bridge;
  settings.setTelegramStatusProvider(() => bridge.liveStatus());

  const pushUserAndAssistantTurn = async (
    threadId: string,
    userText: string,
    assistantText: string,
    intent?: MessageIntent,
    telegram?: OutgoingMessage['telegram'],
  ) => {
    const list = threadEvents.get(threadId) ?? [];
    const startEvent: CoreEvent = {
      type: 'turn.started',
      sessionId: threadId,
      seq: seq++,
      text: userText,
      ...(intent && {intent}),
      ...(telegram && {telegram}),
    };

    const deltaEvent: CoreEvent = {
      type: 'assistant.delta',
      sessionId: threadId,
      seq: seq++,
      text: assistantText,
    };

    const endEvent: CoreEvent = {
      type: 'turn.finished',
      sessionId: threadId,
      seq: seq++,
      status: 'completed',
      usage: {inputTokens: 1, outputTokens: 1},
    };

    list.push(startEvent, deltaEvent, endEvent);
    threadEvents.set(threadId, list);
    runningThreads.add(threadId);
    bridge.onThreadEvent(threadId, startEvent);
    bridge.onThreadEvent(threadId, deltaEvent);
    runningThreads.delete(threadId);
    bridge.onThreadEvent(threadId, endEvent);
    bridge.onTurnFinished(threadId);
    await new Promise(resolve => setTimeout(resolve, 20));
  };

  return {
    documents,
    settings,
    bots,
    bridge,
    calls,
    delivered,
    savedAttachments,
    approvalResponses,
    threadEvents,
    runningThreads,
    childThreads,
    pushUserAndAssistantTurn,
    nextSeq: () => seq++,
    getSettingsChangeCount: () => settingsChangeCount,
    getBotsChangeCount: () => botsChangeCount,
  };
}

// ---------------------------------------------------------------------------
// Formatting & error sanitization
// ---------------------------------------------------------------------------

test('sanitizeTelegramError scrubs bot tokens from error text', () => {
  const err = new Error(
    `Failed POST https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
  );

  const sanitized = sanitizeTelegramError(err, BOT_TOKEN);
  assert.equal(sanitized.includes(BOT_TOKEN), false);
  assert.equal(sanitized.includes('[REDACTED]'), true);
});

test('chunkTelegramMessage splits long text within Telegram 4096-char limit', () => {
  const longText = `${'Paragraph one. '.repeat(200)}\n\n${'Paragraph two. '.repeat(200)}`;
  const chunks = chunkTelegramMessage(longText, 1000);
  assert.ok(chunks.length >= 2);

  for (const chunk of chunks) {
    assert.ok(chunk.length <= 1000);
  }
});

test('markdownToTelegramHtml formats markdown cleanly and extracts link buttons', () => {
  const md =
    'Check **bold**, `code`, and [PR #70](https://github.com/org/repo/pull/70).';

  const html = markdownToTelegramHtml(md);
  assert.ok(html.includes('<b>bold</b>'));
  assert.ok(html.includes('<code>code</code>'));
  assert.ok(
    html.includes('<a href="https://github.com/org/repo/pull/70">PR #70</a>'),
  );

  const buttons = extractTelegramLinkButtons(md);
  assert.ok(buttons);
  assert.equal(buttons.length, 1);
  const firstBtn = buttons[0]?.[0];
  assert.ok(firstBtn && 'url' in firstBtn);
  assert.equal(firstBtn.url, 'https://github.com/org/repo/pull/70');

  const htmlChunks = chunkTelegramHtml(html, 4096);
  assert.equal(htmlChunks.length, 1);
});

// ---------------------------------------------------------------------------
// App-level connect, pairing, and encrypted token storage
// ---------------------------------------------------------------------------

test('connect stores token encrypted, never exposes it in publicSettings, and pairs via /start code', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const connected = await h.bridge.connect({token: BOT_TOKEN});

    assert.equal(connected.enabled, true);
    assert.equal(connected.hasToken, true);
    assert.equal(connected.botUsername, 'loop_shared_bot');
    assert.equal(connected.generalBotId, null);
    h.bridge.setGeneralBot(chief.id);
    assert.ok(connected.pairingCode);

    // Raw token must never appear in serialized public settings.
    assert.equal(JSON.stringify(connected).includes(BOT_TOKEN), false);
    assert.equal(h.settings.telegramToken.get(), BOT_TOKEN);

    // Unauthorized sender without pairing code gets rejected.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        date: 1_700_000_000,
        chat: {id: 555, type: 'private'},
        from: {id: 555, is_bot: false, first_name: 'Stranger'},
        text: 'hello',
      },
    });

    assert.equal(h.delivered.length, 0);

    assert.match(
      String(h.calls.find(c => c.method === 'sendMessage')?.body?.text),
      /Settings → Editor → Telegram/,
    );

    // Owner pairs with /start <code>.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 2,
      message: {
        message_id: 11,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig', username: 'craig'},
        text: `/start ${connected.pairingCode}`,
      },
    });

    const afterPair = h.settings.publicTelegram();
    assert.equal(afterPair.ownerUserId, 777);
    assert.equal(afterPair.ownerChatId, 777);
    assert.equal(afterPair.pairingCode, undefined);

    // Subsequent message from paired owner in General routes to generalBotId (chief).
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 3,
      message: {
        message_id: 12,
        date: 1_700_000_002,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Morning update please',
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.equal(h.delivered[0]?.threadId, chief.threadId);
    assert.ok(h.delivered[0]?.message.text.startsWith(TELEGRAM_INBOUND_PREFIX));
    assert.ok(h.delivered[0]?.message.text.includes('Morning update please'));
  } finally {
    h.bridge.stop();
  }
});

test('disconnect stops polling and optionally removes stored token; refreshPairingCode & setOwner work', async () => {
  const h = await makeHarness();

  try {
    h.bots.save(null, BASE_BOT);
    const connected = await h.bridge.connect({token: BOT_TOKEN});
    const oldCode = connected.pairingCode;

    const refreshed = h.bridge.refreshPairingCode();
    assert.ok(refreshed.pairingCode);
    assert.notEqual(refreshed.pairingCode, oldCode);

    const owned = h.bridge.setOwner(4242);
    assert.equal(owned.ownerUserId, 4242);
    assert.equal(owned.ownerChatId, 4242);

    const customPrompt = h.bridge.setMessagingPrompt(
      'Keep replies ultra crisp.',
    );

    assert.equal(customPrompt.messagingPrompt, 'Keep replies ultra crisp.');

    h.bridge.disconnect(false);
    const kept = h.settings.publicTelegram();
    assert.equal(kept.enabled, false);
    assert.equal(kept.hasToken, true);
    assert.equal(h.settings.telegramToken.get(), BOT_TOKEN);

    h.bridge.disconnect(true);
    const removed = h.settings.publicTelegram();
    assert.equal(removed.enabled, false);
    assert.equal(removed.hasToken, false);
    assert.equal(h.settings.telegramToken.get(), undefined);
  } finally {
    h.bridge.stop();
  }
});

test('owner changes discard topics, profile, queued replies and approvals; a new token requires pairing', async () => {
  const h = await makeHarness();

  try {
    const bot = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    h.bridge.setGeneralBot(bot.id);
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 1,
        message_thread_id: 901,
        date: 1,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig', username: 'craig'},
        text: 'Private question',
      },
    });

    assert.ok(h.settings.telegram?.unmappedTopics);
    const request: CoreEvent = {
      type: 'approval.request',
      sessionId: bot.threadId,
      seq: 1,
      requestId: 'old',
      action: {kind: 'exec', command: 'echo hi'},
    };

    h.bridge.onThreadEvent(bot.threadId, request);
    await new Promise(r => setTimeout(r, 20));
    const card = h.calls.find(c => c.method === 'sendMessage');
    const buttons = card?.body?.reply_markup as {
      inline_keyboard: {callback_data: string}[][];
    };

    const data = buttons.inline_keyboard[0]?.[0]?.callback_data;
    assert.ok(data);
    h.bridge.onThreadEvent(bot.threadId, {...request, requestId: 'queued'});
    h.bridge.setOwner(888);
    assert.equal(h.settings.telegram?.unmappedTopics, undefined);
    assert.equal(h.settings.telegram?.pairedUsername, undefined);
    assert.equal(h.settings.telegram?.pairedName, undefined);
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 2,
      callback_query: {
        id: 'expired',
        from: {id: 888, is_bot: false, first_name: 'New'},
        data,
      },
    });

    assert.equal(h.approvalResponses.length, 0);
    const queued = h.delivered[0];
    assert.ok(queued);
    await h.pushUserAndAssistantTurn(
      bot.threadId,
      queued.message.text,
      'Private reply',
      queued.message.intent,
      queued.message.telegram,
    );

    assert.equal(
      h.calls.filter(c => c.method === 'sendMessage' && c.body?.chat_id === 888)
        .length,
      0,
    );

    const fresh = await h.bridge.connect({token: BOT_TOKEN + 'new'});
    assert.equal(fresh.ownerUserId, undefined);
    assert.equal(fresh.ownerChatId, undefined);
    assert.ok(fresh.pairingCode);
  } finally {
    h.bridge.stop();
  }
});

test('desktop resolution before the outbound task runs skips the approval card', async () => {
  const h = await makeHarness();

  try {
    const bot = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    h.bridge.setGeneralBot(bot.id);
    h.bridge.onThreadEvent(bot.threadId, {
      type: 'approval.request',
      sessionId: bot.threadId,
      seq: 1,
      requestId: 'resolved',
      action: {kind: 'exec', command: 'echo hi'},
    });

    h.bridge.onThreadEvent(bot.threadId, {
      type: 'approval.resolved',
      sessionId: bot.threadId,
      seq: 2,
      requestId: 'resolved',
      approved: false,
    });

    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!h.calls.some(c => c.method === 'sendMessage'));
  } finally {
    h.bridge.stop();
  }
});

test('held messages get a queued notice without typing; only pre-reset replies are suppressed', async () => {
  let now = Date.now();
  const h = await makeHarness(undefined, {now: () => now});
  const send = (id: number, owner: number) =>
    h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: id,
      message: {
        message_id: id,
        date: 1,
        chat: {id: owner, type: 'private'},
        from: {id: owner, is_bot: false, first_name: 'Owner'},
        text: 'Same question',
      },
    });

  try {
    const bot = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    h.bridge.setGeneralBot(bot.id);
    h.runningThreads.add(bot.threadId);
    await send(1, 777);
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!h.calls.some(c => c.method === 'sendChatAction'));
    assert.match(
      String(h.calls.find(c => c.method === 'sendMessage')?.body?.text),
      /queued/i,
    );

    now += 31 * 60_000;
    await send(2, 777);
    h.bridge.setOwner(888);
    await send(3, 888);

    const finish = (index: number, reply: string) => {
      const {text, intent, telegram} = h.delivered[index]!.message;
      assert.equal(intent, undefined);
      assert.ok(telegram);

      return h.pushUserAndAssistantTurn(
        bot.threadId,
        text,
        reply,
        intent,
        telegram,
      );
    };

    // Send now starts the new owner's identical question before either old one.
    await finish(2, 'New reply');
    await finish(0, 'Old reply 1');
    await finish(1, 'Old reply 2');
    const sent = h.calls.filter(
      c => c.method === 'sendMessage' && c.body?.chat_id === 888,
    );

    assert.ok(!sent.some(c => String(c.body?.text).includes('Old reply')));
    assert.equal(sent.at(-1)?.body?.text, 'New reply');
  } finally {
    h.bridge.stop();
  }
});

test('disabling Show in Telegram during topic creation prevents a stale mapping', async () => {
  const h = await makeHarness();

  try {
    const bot = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    const creating = h.bridge.setBotShowInTelegram(bot.id, true);
    assert.ok(h.calls.some(c => c.method === 'createForumTopic'));
    await h.bridge.setBotShowInTelegram(bot.id, false);
    await creating;
    assert.equal(h.settings.telegram?.botTopics?.[bot.id], undefined);
  } finally {
    h.bridge.stop();
  }
});

test('changing owner mid-send stops remaining chunks and replaces the mapped topic', async () => {
  const h = await makeHarness({
    onSendMessage: () => {
      h.bridge.setOwner(888);

      return {status: 200, body: {ok: true, result: {message_id: 42}}};
    },
  });

  try {
    const bot = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setBotShowInTelegram(bot.id, true);
    const oldTopic = h.settings.telegram?.botTopics?.[bot.id];
    assert.ok(oldTopic);
    await h.pushUserAndAssistantTurn(
      bot.threadId,
      'Question',
      'x'.repeat(9000),
    );

    const sent = h.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.body?.chat_id, 777);
    const newTopic = h.settings.telegram?.botTopics?.[bot.id];
    assert.ok(newTopic);
    assert.notEqual(newTopic, oldTopic);
  } finally {
    h.bridge.stop();
  }
});

// ---------------------------------------------------------------------------
// Per-bot "Show in Telegram" topic lifecycle (create, rename, unlink, closed)
// ---------------------------------------------------------------------------

test('Show in Telegram creates a persistent topic, renames it when bot is renamed, and unlinks cleanly when disabled or closed', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const eng = h.bots.save(null, {...BASE_BOT, name: 'Engineering'});

    await h.bridge.connect({token: BOT_TOKEN});
    h.bridge.setOwner(777);
    h.bridge.setGeneralBot(chief.id);

    // Toggle "Show in Telegram" on for Engineering -> calls createForumTopic.
    await h.bridge.setBotShowInTelegram(eng.id, true);
    const topicId = h.settings.publicTelegram().botTopics?.[eng.id];
    assert.ok(topicId !== undefined);
    assert.equal(h.bots.get(eng.id)?.showInTelegram, true);
    assert.equal(
      h.calls.some(
        c => c.method === 'createForumTopic' && c.body?.name === 'Engineering',
      ),
      true,
    );

    // Inbound message in Engineering's topic routes to Engineering, NOT Chief of Staff.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 10,
      message: {
        message_id: 20,
        message_thread_id: topicId,
        date: 1_700_000_010,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Check build status',
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.equal(h.delivered[0]?.threadId, eng.threadId);

    // Reply from Engineering lands back in Engineering's topic.
    await h.pushUserAndAssistantTurn(
      eng.threadId,
      h.delivered[0]!.message.text,
      'Build is green.',
    );

    const replyCall = h.calls.find(
      c =>
        c.method === 'sendMessage' &&
        String(c.body?.text ?? '').includes('Build is green.'),
    );

    assert.ok(replyCall);
    assert.equal(replyCall.body?.message_thread_id, topicId);

    // Renaming Engineering syncs the Telegram topic title via editForumTopic.
    h.bots.save(eng.id, {...BASE_BOT, name: 'Platform Eng'});
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(
      h.calls.some(
        c =>
          c.method === 'editForumTopic' &&
          c.body?.message_thread_id === topicId &&
          c.body?.name === 'Platform Eng',
      ),
      true,
    );

    // Disabling "Show in Telegram" unlinks the topic without deleting the bot.
    await h.bridge.setBotShowInTelegram(eng.id, false);
    assert.equal(h.settings.publicTelegram().botTopics?.[eng.id], undefined);
    assert.equal(h.bots.get(eng.id)?.showInTelegram, undefined);
    assert.ok(h.bots.get(eng.id));

    // Re-enable -> new topic, then simulate Telegram forum_topic_closed event -> unlinks cleanly.
    await h.bridge.setBotShowInTelegram(eng.id, true);
    const secondTopicId = h.settings.publicTelegram().botTopics?.[eng.id];
    assert.ok(secondTopicId !== undefined);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 11,
      message: {
        message_id: 21,
        message_thread_id: secondTopicId,
        date: 1_700_000_011,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        forum_topic_closed: {},
      },
    });

    assert.equal(h.settings.publicTelegram().botTopics?.[eng.id], undefined);
    assert.equal(h.bots.get(eng.id)?.showInTelegram, undefined);
    assert.ok(h.bots.get(eng.id));
    assert.equal(h.settings.publicTelegram().generalBotId, chief.id);
  } finally {
    h.bridge.stop();
  }
});

test('retry only a throttled chunk and fall back without rejected buttons or replaying text', async () => {
  let throttled = false;
  const delivered: string[] = [];
  const h = await makeHarness({
    onSendMessage: body => {
      if (!throttled) {
        throttled = true;

        return {
          status: 429,
          body: {ok: false, error_code: 429, parameters: {retry_after: 0}},
        };
      }

      if (body.reply_markup) {
        return {
          status: 400,
          body: {ok: false, error_code: 400, description: 'BUTTON_URL_INVALID'},
        };
      }

      delivered.push(String(body.text));

      return {status: 200, body: {ok: true, result: {message_id: 1}}};
    },
  });

  try {
    const bot = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    h.bridge.setGeneralBot(bot.id);
    await h.pushUserAndAssistantTurn(
      bot.threadId,
      'test',
      `first ${'x'.repeat(4100)} [site](https://example.org)`,
    );

    assert.equal(delivered.join('').match(/first/g)?.length, 1);
    assert.match(delivered.at(-1) ?? '', /site \(https:\/\/example.org\)/);
    assert.equal(h.calls.filter(c => c.body?.reply_markup).length, 1);
  } finally {
    h.bridge.stop();
  }
});

test('thread not found error when sending to a bot topic unlinks it cleanly and falls back to General', async () => {
  let failedOnce = false;
  const h = await makeHarness({
    onSendMessage: body => {
      if (body.message_thread_id === 100 && !failedOnce) {
        failedOnce = true;

        return {
          status: 400,
          body: {
            ok: false,
            error_code: 400,
            description: 'Bad Request: message thread not found',
          },
        };
      }

      return {
        status: 200,
        body: {
          ok: true,
          result: {
            message_id: 601,
            date: 1_700_000_000,
            chat: {id: 777, type: 'private'},
            text: String(body.text ?? ''),
          },
        },
      };
    },
  });

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const eng = h.bots.save(null, {...BASE_BOT, name: 'Engineering'});
    await h.bridge.connect({token: BOT_TOKEN});
    h.bridge.setOwner(777);
    h.bridge.setGeneralBot(chief.id);
    await h.bridge.setBotShowInTelegram(eng.id, true);
    const topicId = h.settings.publicTelegram().botTopics?.[eng.id];
    assert.equal(topicId, 100);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        message_thread_id: 100,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Status?',
      },
    });

    await h.pushUserAndAssistantTurn(
      eng.threadId,
      h.delivered[0]!.message.text,
      'All systems nominal.',
    );

    // Topic 100 should now be unlinked, and the fallback sendMessage should have landed in General (no message_thread_id).
    assert.equal(h.settings.publicTelegram().botTopics?.[eng.id], undefined);
    assert.equal(h.bots.get(eng.id)?.showInTelegram, undefined);
    const fallbackSend = h.calls.find(
      c =>
        c.method === 'sendMessage' &&
        c.body?.message_thread_id === undefined &&
        String(c.body?.text ?? '').includes('All systems nominal.'),
    );

    assert.ok(fallbackSend);
  } finally {
    h.bridge.stop();
  }
});

// ---------------------------------------------------------------------------
// Controls General transfer
// ---------------------------------------------------------------------------

test('desktop replies are not mirrored to Telegram until a bot opts in', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.pushUserAndAssistantTurn(
      chief.threadId,
      'Private?',
      'Desktop only',
    );

    assert.equal(
      h.calls.some(c => c.method === 'sendMessage'),
      false,
    );

    h.bridge.setGeneralBot(chief.id);
    await h.pushUserAndAssistantTurn(chief.threadId, 'Share?', 'Shared');
    const sent = h.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.body?.text, 'Shared');
  } finally {
    h.bridge.stop();
  }
});

test('setGeneralBot transfers General ownership cleanly so only one bot holds Controls General', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const ops = h.bots.save(null, {...BASE_BOT, name: 'Ops'});

    await h.bridge.connect({token: BOT_TOKEN});
    h.bridge.setOwner(777);
    h.bridge.setGeneralBot(chief.id);
    assert.equal(h.settings.publicTelegram().generalBotId, chief.id);

    // Transfer General to Ops.
    const updated = h.bridge.setGeneralBot(ops.id);
    assert.equal(updated.generalBotId, ops.id);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Who is on call?',
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.equal(h.delivered[0]?.threadId, ops.threadId);
  } finally {
    h.bridge.stop();
  }
});

// ---------------------------------------------------------------------------
// Sticky async routing: message_bot & loop_threads + spawned child approvals
// ---------------------------------------------------------------------------

test('sticky async routing returns message_bot [Answer from ...] back to originating Telegram topic T', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const analyst = h.bots.save(null, {...BASE_BOT, name: 'Analyst'});

    await h.bridge.connect({token: BOT_TOKEN});
    h.bridge.setOwner(777);
    h.bridge.setGeneralBot(chief.id);

    // User messages Chief of Staff in an unmapped manual topic 301 ("Q4 Planning").
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        message_thread_id: 301,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Ask Analyst for Q4 revenue',
        reply_to_message: {
          message_id: 1,
          date: 1_700_000_000,
          chat: {id: 777, type: 'private'},
          forum_topic_created: {name: 'Q4 Planning'},
        },
      },
    });

    // Chief's turn starts in topic 301 and delegates to Analyst via message_bot.
    const startEvent: CoreEvent = {
      type: 'turn.started',
      sessionId: chief.threadId,
      seq: h.nextSeq(),
      text: h.delivered[0]!.message.text,
    };

    const deltaEvent: CoreEvent = {
      type: 'assistant.delta',
      sessionId: chief.threadId,
      seq: h.nextSeq(),
      text: 'Checking with Analyst.',
    };

    const endEvent: CoreEvent = {
      type: 'turn.finished',
      sessionId: chief.threadId,
      seq: h.nextSeq(),
      status: 'completed',
      usage: {inputTokens: 1, outputTokens: 1},
    };

    h.threadEvents.set(chief.threadId, [startEvent, deltaEvent, endEvent]);
    h.bridge.onThreadEvent(chief.threadId, startEvent);
    // Delegation happens mid-turn!
    h.bridge.recordBotDelegation(chief.id, analyst.id);
    h.bridge.onThreadEvent(chief.threadId, deltaEvent);
    h.bridge.onThreadEvent(chief.threadId, endEvent);
    h.bridge.onTurnFinished(chief.threadId);
    await new Promise(resolve => setTimeout(resolve, 20));

    // Later, Analyst replies back to Chief with intent {kind: 'bot-reply', fromId: analyst.id}.
    await h.pushUserAndAssistantTurn(
      chief.threadId,
      '[Answer from Analyst]\nQ4 revenue is $4.2M.',
      'Analyst reports Q4 revenue is $4.2M.',
      {
        kind: 'bot-reply',
        fromId: analyst.id,
        fromName: analyst.name,
        chain: [chief.id],
      },
    );

    const asyncReply = h.calls.find(
      c =>
        c.method === 'sendMessage' &&
        String(c.body?.text ?? '').includes(
          'Analyst reports Q4 revenue is $4.2M.',
        ),
    );

    assert.ok(asyncReply);
    assert.equal(asyncReply.body?.message_thread_id, 301);
  } finally {
    h.bridge.stop();
  }
});

test('sticky async routing returns loop_threads child approvals and [Message from ...] back to topic T without auto-creating topics', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN});
    h.bridge.setOwner(777);
    h.bridge.setGeneralBot(chief.id);

    // User messages Chief in manual topic 404 ("Auth Refactor").
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        message_thread_id: 404,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Start a thread to fix auth tests',
        reply_to_message: {
          message_id: 1,
          date: 1_700_000_000,
          chat: {id: 777, type: 'private'},
          forum_topic_created: {name: 'Auth Refactor'},
        },
      },
    });

    const childThreadId = 'child-thread-auth-1';
    h.childThreads.set(childThreadId, {
      botId: chief.id,
      title: 'Fix auth tests',
    });

    // Chief starts turn in topic 404 and spawns childThreadId.
    const startEvent: CoreEvent = {
      type: 'turn.started',
      sessionId: chief.threadId,
      seq: h.nextSeq(),
      text: h.delivered[0]!.message.text,
    };

    const deltaEvent: CoreEvent = {
      type: 'assistant.delta',
      sessionId: chief.threadId,
      seq: h.nextSeq(),
      text: 'Started a coding thread for auth tests.',
    };

    const endEvent: CoreEvent = {
      type: 'turn.finished',
      sessionId: chief.threadId,
      seq: h.nextSeq(),
      status: 'completed',
      usage: {inputTokens: 1, outputTokens: 1},
    };

    h.threadEvents.set(chief.threadId, [startEvent, deltaEvent, endEvent]);
    h.bridge.onThreadEvent(chief.threadId, startEvent);
    h.bridge.recordThreadDelegation(chief.id, childThreadId);
    h.bridge.onThreadEvent(chief.threadId, deltaEvent);
    h.bridge.onThreadEvent(chief.threadId, endEvent);
    h.bridge.onTurnFinished(chief.threadId);
    await new Promise(resolve => setTimeout(resolve, 20));

    // Must NOT have called createForumTopic for the spawned coding thread!
    assert.equal(
      h.calls.some(c => c.method === 'createForumTopic'),
      false,
    );

    // Child thread requests approval -> must land in topic 404!
    h.bridge.onThreadEvent(childThreadId, {
      type: 'approval.request',
      sessionId: childThreadId,
      seq: h.nextSeq(),
      requestId: 'req-child-1',
      action: {kind: 'exec', command: 'pnpm test'},
    });

    await new Promise(resolve => setTimeout(resolve, 20));

    const approvalCall = h.calls.find(
      c =>
        c.method === 'sendMessage' &&
        String(c.body?.text ?? '').includes('pnpm test'),
    );

    assert.ok(approvalCall);
    assert.equal(approvalCall.body?.message_thread_id, 404);

    // Later, child thread finishes and posts [Message from Fix auth tests] back to Chief.
    await h.pushUserAndAssistantTurn(
      chief.threadId,
      '[Message from Fix auth tests]\nAll 12 auth tests pass.',
      'The auth tests are fixed and passing.',
      {kind: 'task-reply', threadId: childThreadId, title: 'Fix auth tests'},
    );

    const outcomeCall = h.calls.find(
      c =>
        c.method === 'sendMessage' &&
        String(c.body?.text ?? '').includes(
          'The auth tests are fixed and passing.',
        ),
    );

    assert.ok(outcomeCall);
    assert.equal(outcomeCall.body?.message_thread_id, 404);
  } finally {
    h.bridge.stop();
  }
});

// ---------------------------------------------------------------------------
// Unmapped / manually created Telegram topics with context framing
// ---------------------------------------------------------------------------

test('unmapped topics route to generalBotId, persist title + edits + snippets, and frame topic switches', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN});
    h.bridge.setOwner(777);
    h.bridge.setGeneralBot(chief.id);

    // 1. Message in unmapped topic 501 ("Release Prep").
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        message_thread_id: 501,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Cut v2.4 today?',
        reply_to_message: {
          message_id: 1,
          date: 1_700_000_000,
          chat: {id: 777, type: 'private'},
          forum_topic_created: {name: 'Release Prep'},
        },
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.equal(h.delivered[0]?.threadId, chief.threadId);
    assert.ok(
      h.delivered[0]?.message.text.includes(
        '[From Telegram · Topic "Release Prep"]',
      ),
    );

    // Reply records assistant snippet on topic 501.
    await h.pushUserAndAssistantTurn(
      chief.threadId,
      h.delivered[0]!.message.text,
      'Yes, v2.4 changelog is ready.',
    );

    // 2. Rename topic 501 via forum_topic_edited service message.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 2,
      message: {
        message_id: 11,
        message_thread_id: 501,
        date: 1_700_000_002,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        forum_topic_edited: {name: 'v2.4 Release'},
      },
    });

    assert.equal(
      h.settings.telegram?.unmappedTopics?.['501']?.title,
      'v2.4 Release',
    );

    // 3. Switch to General topic (message_thread_id undefined).
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 3,
      message: {
        message_id: 12,
        date: 1_700_000_003,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Quick unrelated check',
      },
    });

    // 4. Switch BACK to topic 501 with a short reply ("Ship it") -> must include new title AND recent snippets!
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 4,
      message: {
        message_id: 13,
        message_thread_id: 501,
        date: 1_700_000_004,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Ship it',
      },
    });

    const switchedMsg = h.delivered[2]?.message.text ?? '';
    assert.ok(switchedMsg.includes('[From Telegram · Topic "v2.4 Release"]'));
    assert.ok(switchedMsg.includes('Recent messages in this topic:'));
    assert.ok(switchedMsg.includes('Cut v2.4 today?'));
    assert.ok(switchedMsg.includes('Yes, v2.4 changelog is ready.'));
    assert.ok(switchedMsg.includes('Ship it'));
  } finally {
    h.bridge.stop();
  }
});

// ---------------------------------------------------------------------------
// Per-bot FIFO queuedReplies / activeTurnReply ordering (PR #69 guarantee)
// ---------------------------------------------------------------------------

test('FIFO queuedReplies preserves topic routing when two Telegram messages arrive back-to-back in different topics', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN});
    h.bridge.setOwner(777);
    h.bridge.setGeneralBot(chief.id);

    // Two messages arrive on the General bot from different topics before either finishes.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 1,
      message: {
        message_id: 10,
        message_thread_id: 601,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'First in topic 601',
      },
    });

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 2,
      message: {
        message_id: 11,
        message_thread_id: 602,
        date: 1_700_000_002,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Second in topic 602',
      },
    });

    // Turn 1 finishes -> lands in topic 601.
    await h.pushUserAndAssistantTurn(
      chief.threadId,
      h.delivered[0]!.message.text,
      'Reply one for 601',
    );

    // Turn 2 finishes -> lands in topic 602.
    await h.pushUserAndAssistantTurn(
      chief.threadId,
      h.delivered[1]!.message.text,
      'Reply two for 602',
    );

    const send1 = h.calls.find(
      c =>
        c.method === 'sendMessage' &&
        String(c.body?.text ?? '').includes('Reply one for 601'),
    );

    const send2 = h.calls.find(
      c =>
        c.method === 'sendMessage' &&
        String(c.body?.text ?? '').includes('Reply two for 602'),
    );

    assert.equal(send1?.body?.message_thread_id, 601);
    assert.equal(send2?.body?.message_thread_id, 602);
  } finally {
    h.bridge.stop();
  }
});

// ---------------------------------------------------------------------------
// Bot guidance includes app-level Telegram prompt for General / shown bots
// ---------------------------------------------------------------------------

test('botContext includes app-level Telegram messaging prompt for generalBotId and showInTelegram bots', async () => {
  const h = await makeHarness();
  const chief = h.bots.save(null, BASE_BOT);
  const hidden = h.bots.save(null, {...BASE_BOT, name: 'Hidden Bot'});
  const shown = h.bots.save(null, {
    ...BASE_BOT,
    name: 'Shown Bot',
    showInTelegram: true,
  });

  const appTg = {
    enabled: true,
    botUsername: 'loop_shared_bot',
    ownerUserId: 777,
    ownerChatId: 777,
    generalBotId: chief.id,
  };

  const chiefCtx = botContext(chief, undefined, undefined, false, appTg);

  assert.ok(chiefCtx.includes('@loop_shared_bot'));
  assert.ok(chiefCtx.includes(DEFAULT_TELEGRAM_MESSAGING_PROMPT));

  const shownCtx = botContext(shown, undefined, undefined, false, appTg);

  assert.ok(shownCtx.includes('@loop_shared_bot'));

  const hiddenCtx = botContext(hidden, undefined, undefined, false, appTg);

  assert.equal(hiddenCtx.includes('@loop_shared_bot'), false);
});

// ---------------------------------------------------------------------------
// Typing indicator during turns (no streaming drafts)
// ---------------------------------------------------------------------------

test('uses typing indicator only during a turn, targets topic, never calls sendMessageDraft, and sends single final sendMessage', async () => {
  const h = await makeHarness(undefined, {typingIntervalMs: 35});

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const sales = h.bots.save(null, {
      ...BASE_BOT,
      name: 'Sales',
      showInTelegram: true,
    });

    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);
    await new Promise(r => setTimeout(r, 25));

    const salesTopicId = h.settings.telegram?.botTopics?.[sales.id];
    assert.ok(salesTopicId !== undefined);

    // Internal bot-to-bot handoff turns must not send typing indicators or drafts.
    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 1,
      type: 'turn.started',
      text: '[From Chief] check pipeline',
      intent: {
        kind: 'bot',
        fromId: chief.id,
        fromName: chief.name,
        chain: [chief.id],
      },
    });

    await new Promise(r => setTimeout(r, 50));
    assert.equal(h.calls.filter(c => c.method === 'sendChatAction').length, 0);
    assert.equal(
      h.calls.filter(c => c.method === 'sendMessageDraft').length,
      0,
    );

    // Inbound message in Sales topic -> starts typing in that topic.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 700,
      message: {
        message_id: 70,
        message_thread_id: salesTopicId,
        is_topic_message: true,
        date: Math.floor(Date.now() / 1000),
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Summarize pipeline',
      },
    });

    h.runningThreads.add(sales.threadId);
    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 10,
      type: 'turn.started',
      text: `${TELEGRAM_INBOUND_PREFIX} Summarize pipeline`,
    });

    // Assistant deltas do not trigger sendMessageDraft.
    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 11,
      type: 'assistant.delta',
      text: 'Checking **pipeline',
    });

    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 12,
      type: 'assistant.delta',
      text: '** now...',
    });

    // Wait for at least one periodic typing refresh.
    await new Promise(r => setTimeout(r, 90));

    const typingDuringTurn = h.calls.filter(c => c.method === 'sendChatAction');
    assert.ok(typingDuringTurn.length >= 2);

    for (const call of typingDuringTurn) {
      assert.equal(call.body?.chat_id, 777);
      assert.equal(call.body?.action, 'typing');
      assert.equal(call.body?.message_thread_id, salesTopicId);
    }

    assert.equal(
      h.calls.filter(c => c.method === 'sendMessageDraft').length,
      0,
    );

    // Finishing the turn stops typing and sends the single final formatted HTML reply to the same topic.
    const events: CoreEvent[] = [
      {
        sessionId: sales.threadId,
        seq: 10,
        type: 'turn.started',
        text: `${TELEGRAM_INBOUND_PREFIX} Summarize pipeline`,
      },
      {
        sessionId: sales.threadId,
        seq: 11,
        type: 'assistant.delta',
        text: 'Done: **2 deals** closing this week.',
      },
      {
        sessionId: sales.threadId,
        seq: 14,
        type: 'turn.finished',
        status: 'completed',
        usage: {inputTokens: 0, outputTokens: 0},
      },
    ];

    h.runningThreads.delete(sales.threadId);
    h.threadEvents.set(sales.threadId, events);
    h.bridge.onThreadEvent(sales.threadId, events[2]!);
    h.bridge.onTurnFinished(sales.threadId);
    await new Promise(r => setTimeout(r, 25));

    const typingCountAfterFinish = h.calls.filter(
      c => c.method === 'sendChatAction',
    ).length;

    const sent = h.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.body?.message_thread_id, salesTopicId);
    assert.equal(sent[0]?.body?.parse_mode, 'HTML');
    assert.equal(
      sent[0]?.body?.text,
      'Done: <b>2 deals</b> closing this week.',
    );

    assert.equal(
      h.calls.filter(c => c.method === 'sendMessageDraft').length,
      0,
    );

    // Typing timer must be stopped after turn.finished.
    await new Promise(r => setTimeout(r, 90));
    assert.equal(
      h.calls.filter(c => c.method === 'sendChatAction').length,
      typingCountAfterFinish,
    );
  } finally {
    h.bridge.stop();
  }
});

test('stops typing indicator on approval.request and resumes on approval.resolved in the same topic', async () => {
  const h = await makeHarness(undefined, {typingIntervalMs: 30});

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const sales = h.bots.save(null, {
      ...BASE_BOT,
      name: 'Sales',
      showInTelegram: true,
    });

    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);
    await new Promise(r => setTimeout(r, 25));

    const salesTopicId = h.settings.telegram?.botTopics?.[sales.id];
    assert.ok(salesTopicId !== undefined);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 710,
      message: {
        message_id: 71,
        message_thread_id: salesTopicId,
        is_topic_message: true,
        date: Math.floor(Date.now() / 1000),
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Run report',
      },
    });

    h.runningThreads.add(sales.threadId);
    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 1,
      type: 'turn.started',
      text: `${TELEGRAM_INBOUND_PREFIX} Run report`,
    });

    await new Promise(r => setTimeout(r, 45));
    const typingBeforeApproval = h.calls.filter(
      c => c.method === 'sendChatAction',
    ).length;

    assert.ok(typingBeforeApproval >= 1);

    // Waiting for user approval must stop the typing indicator.
    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 2,
      type: 'approval.request',
      requestId: 'req-1',
      action: {
        kind: 'exec',
        command: 'echo hi',
      },
    });

    await new Promise(r => setTimeout(r, 80));
    const typingWhileWaiting = h.calls.filter(
      c => c.method === 'sendChatAction',
    ).length;

    assert.equal(typingWhileWaiting, typingBeforeApproval);

    // Once approved, typing resumes in the same topic.
    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 3,
      type: 'approval.resolved',
      requestId: 'req-1',
      approved: true,
    });

    await new Promise(r => setTimeout(r, 45));
    const typingAfterResume = h.calls.filter(
      c => c.method === 'sendChatAction',
    );

    assert.ok(typingAfterResume.length > typingWhileWaiting);
    assert.equal(
      typingAfterResume.at(-1)?.body?.message_thread_id,
      salesTopicId,
    );

    // Failed turn stops typing cleanly.
    h.runningThreads.delete(sales.threadId);
    h.bridge.onThreadEvent(sales.threadId, {
      sessionId: sales.threadId,
      seq: 4,
      type: 'turn.finished',
      status: 'failed',
      error: 'network error',
      usage: {inputTokens: 0, outputTokens: 0},
    });

    const typingAfterFail = h.calls.filter(
      c => c.method === 'sendChatAction',
    ).length;

    await new Promise(r => setTimeout(r, 80));
    assert.equal(
      h.calls.filter(c => c.method === 'sendChatAction').length,
      typingAfterFail,
    );

    assert.equal(
      h.calls.filter(c => c.method === 'sendMessageDraft').length,
      0,
    );
  } finally {
    h.bridge.stop();
  }
});

test('late assistant.delta and approval.resolved after turn.finished do not restart typing or send drafts', async () => {
  const h = await makeHarness(undefined, {typingIntervalMs: 30});

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    h.runningThreads.add(chief.threadId);
    h.bridge.onThreadEvent(chief.threadId, {
      sessionId: chief.threadId,
      seq: 1,
      type: 'turn.started',
      text: `${TELEGRAM_INBOUND_PREFIX} Check status`,
    });

    await new Promise(r => setTimeout(r, 15));
    const typingBeforeFinish = h.calls.filter(
      c => c.method === 'sendChatAction',
    ).length;

    assert.equal(typingBeforeFinish, 1);

    h.bridge.onThreadEvent(chief.threadId, {
      sessionId: chief.threadId,
      seq: 2,
      type: 'turn.finished',
      status: 'completed',
      usage: {inputTokens: 0, outputTokens: 0},
    });

    // Emit late delta and late approval.resolved even while runningThreads still has the thread.
    h.bridge.onThreadEvent(chief.threadId, {
      sessionId: chief.threadId,
      seq: 3,
      type: 'assistant.delta',
      text: 'late delta that should be ignored',
    });

    h.bridge.onThreadEvent(chief.threadId, {
      sessionId: chief.threadId,
      seq: 4,
      type: 'approval.resolved',
      requestId: 'req-late',
      approved: true,
    });

    await new Promise(r => setTimeout(r, 70));

    assert.equal(
      h.calls.filter(c => c.method === 'sendChatAction').length,
      typingBeforeFinish,
    );

    assert.equal(
      h.calls.filter(c => c.method === 'sendMessageDraft').length,
      0,
    );
  } finally {
    h.bridge.stop();
  }
});

test('getUpdates subscribes only to message and callback_query', async () => {
  const seenAllowedUpdates: unknown[] = [];

  const h = await makeHarness({
    getUpdatesHandler: async (body, signal) => {
      seenAllowedUpdates.push(body.allowed_updates);

      await new Promise<void>((_, reject) => {
        if (signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));

          return;
        }

        signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          {once: true},
        );
      });

      return [];
    },
  });

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);
    await new Promise(r => setTimeout(r, 15));

    assert.ok(seenAllowedUpdates.length >= 1);
    assert.deepEqual(seenAllowedUpdates[0], ['message', 'callback_query']);
  } finally {
    h.bridge.stop();
  }
});

// ---------------------------------------------------------------------------
// Inbound Telegram images (photos, image documents, captions, downscaling)
// ---------------------------------------------------------------------------

const SAMPLE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]);

test('inbound photo with caption picks largest fitting PhotoSize, downloads bytes, and delivers attachment in topic', async () => {
  const h = await makeHarness({
    onGetFile: body => ({
      status: 200,
      body: {
        ok: true,
        result: {
          file_id: String(body.file_id),
          file_unique_id: `uniq-${String(body.file_id)}`,
          file_size: 42_000,
          file_path: 'photos/file_large.jpg',
        },
      },
    }),
    onDownloadFile: () => {
      // A topic unlink during download must not move the caption to General.
      h.settings.updateTelegram(prev => prev && {...prev, botTopics: {}});

      return {status: 200, body: SAMPLE_JPEG};
    },
  });

  try {
    const chief = h.bots.save(null, BASE_BOT);
    const sales = h.bots.save(null, {
      ...BASE_BOT,
      name: 'Sales',
      showInTelegram: true,
    });

    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);
    await new Promise(r => setTimeout(r, 20));

    const salesTopicId = h.settings.telegram?.botTopics?.[sales.id];
    assert.ok(salesTopicId !== undefined);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 901,
      message: {
        message_id: 91,
        message_thread_id: salesTopicId,
        is_topic_message: true,
        date: 1_700_000_001,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        photo: [
          {
            file_id: 'photo_small',
            file_unique_id: 'u1',
            width: 320,
            height: 240,
            file_size: 5_000,
          },
          {
            file_id: 'photo_large',
            file_unique_id: 'u2',
            width: 1280,
            height: 960,
            file_size: 42_000,
          },
          {
            file_id: 'photo_too_big',
            file_unique_id: 'u3',
            width: 8000,
            height: 6000,
            file_size: 25 * 1024 * 1024,
          },
        ],
        caption: 'Check this chart',
      },
    });

    const getFileCall = h.calls.find(c => c.method === 'getFile');
    assert.equal(getFileCall?.body?.file_id, 'photo_large');

    assert.equal(h.savedAttachments.length, 1);
    assert.equal(h.savedAttachments[0]?.threadId, sales.threadId);
    assert.equal(h.savedAttachments[0]?.mediaType, 'image/jpeg');
    assert.equal(h.savedAttachments[0]?.name, 'file_large.jpg');
    assert.deepEqual(h.savedAttachments[0]?.data, SAMPLE_JPEG);

    assert.equal(h.delivered.length, 1);
    assert.equal(h.delivered[0]?.threadId, sales.threadId);
    assert.equal(
      h.delivered[0]?.message.text,
      `${TELEGRAM_INBOUND_PREFIX} Check this chart`,
    );

    assert.equal(h.delivered[0]?.message.attachments.length, 1);
    assert.equal(
      h.delivered[0]?.message.attachments[0]?.mediaType,
      'image/jpeg',
    );

    // Reply routes back into the originating Sales topic.
    await h.pushUserAndAssistantTurn(
      sales.threadId,
      h.delivered[0]!.message.text,
      'Revenue is up 14%.',
    );

    const sent = h.calls.find(c => c.method === 'sendMessage');
    assert.equal(sent?.body?.message_thread_id, salesTopicId);
    assert.deepEqual(sent?.body?.reply_parameters, {
      message_id: 91,
      allow_sending_without_reply: true,
    });
  } finally {
    h.bridge.stop();
  }
});

test('inbound photo without caption delivers fallback prompt and image attachment', async () => {
  const h = await makeHarness({
    onDownloadFile: () => ({status: 200, body: SAMPLE_JPEG}),
  });

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 902,
      message: {
        message_id: 92,
        date: 1_700_000_002,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        photo: [
          {
            file_id: 'photo_only',
            file_unique_id: 'u_only',
            width: 800,
            height: 600,
            file_size: 12_000,
          },
        ],
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.equal(h.delivered[0]?.threadId, chief.threadId);
    assert.equal(
      h.delivered[0]?.message.text,
      `${TELEGRAM_INBOUND_PREFIX} [Image attached]`,
    );

    assert.equal(h.delivered[0]?.message.attachments.length, 1);
    assert.equal(
      h.delivered[0]?.message.attachments[0]?.mediaType,
      'image/jpeg',
    );
  } finally {
    h.bridge.stop();
  }
});

test('inbound image document (image/png) with caption downloads and attaches PNG', async () => {
  const h = await makeHarness({
    onGetFile: () => ({
      status: 200,
      body: {
        ok: true,
        result: {
          file_id: 'doc_png_1',
          file_unique_id: 'u_png_1',
          file_size: 8_192,
          file_path: 'documents/file_7.png',
        },
      },
    }),
    onDownloadFile: () => ({status: 200, body: SAMPLE_PNG}),
  });

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 903,
      message: {
        message_id: 93,
        date: 1_700_000_003,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        document: {
          file_id: 'doc_png_1',
          file_unique_id: 'u_png_1',
          file_name: 'screenshot.png',
          mime_type: 'image/png',
          file_size: 8_192,
        },
        caption: 'UI glitch here',
      },
    });

    assert.equal(h.savedAttachments.length, 1);
    assert.equal(h.savedAttachments[0]?.name, 'screenshot.png');
    assert.equal(h.savedAttachments[0]?.mediaType, 'image/png');
    assert.deepEqual(h.savedAttachments[0]?.data, SAMPLE_PNG);

    assert.equal(h.delivered.length, 1);
    assert.equal(
      h.delivered[0]?.message.text,
      `${TELEGRAM_INBOUND_PREFIX} UI glitch here`,
    );

    assert.equal(
      h.delivered[0]?.message.attachments[0]?.mediaType,
      'image/png',
    );
  } finally {
    h.bridge.stop();
  }
});

test('oversized inbound image (>20 MB) replies with error in originating topic without downloading', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 904,
      message: {
        message_id: 94,
        message_thread_id: 505,
        date: 1_700_000_004,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        document: {
          file_id: 'doc_huge',
          file_unique_id: 'u_huge',
          file_name: 'huge.png',
          mime_type: 'image/png',
          file_size: 25 * 1024 * 1024,
        },
        caption: 'Too big',
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.match(
      h.delivered[0]?.message.text ?? '',
      /Too big\n\n\[Image could not be processed\]/,
    );

    assert.deepEqual(h.delivered[0]?.message.attachments, []);
    assert.equal(h.calls.filter(c => c.method === 'getFile').length, 0);

    const errSend = h.calls.find(c => c.method === 'sendMessage');
    assert.ok(String(errSend?.body?.text ?? '').includes('20 MB'));
    assert.equal(errSend?.body?.message_thread_id, 505);
    assert.deepEqual(errSend?.body?.reply_parameters, {
      message_id: 94,
      allow_sending_without_reply: true,
    });
  } finally {
    h.bridge.stop();
  }
});

test('caption-only non-image media delivers caption, and image download failure replies with sanitized error', async () => {
  const h = await makeHarness({
    onGetFile: () => ({
      status: 500,
      body: {
        ok: false,
        error_code: 500,
        description: `Internal error for ${BOT_TOKEN}`,
      },
    }),
  });

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    // Non-image PDF document with a caption -> delivers caption text without downloading.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 905,
      message: {
        message_id: 95,
        date: 1_700_000_005,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        document: {
          file_id: 'doc_pdf',
          file_unique_id: 'u_pdf',
          file_name: 'report.pdf',
          mime_type: 'application/pdf',
          file_size: 50_000,
        },
        caption: 'Please review the Q4 numbers',
      },
    });

    assert.equal(h.delivered.length, 1);
    assert.equal(
      h.delivered[0]?.message.text,
      `${TELEGRAM_INBOUND_PREFIX} Please review the Q4 numbers`,
    );

    assert.equal(h.delivered[0]?.message.attachments.length, 0);
    assert.equal(h.calls.filter(c => c.method === 'getFile').length, 0);

    // Image download failure -> replies with sanitized error and does not leak token.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 906,
      message: {
        message_id: 96,
        message_thread_id: 506,
        date: 1_700_000_006,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        photo: [
          {
            file_id: 'photo_fail',
            file_unique_id: 'u_fail',
            width: 800,
            height: 600,
            file_size: 10_000,
          },
        ],
        caption: 'Broken download',
      },
    });

    assert.equal(h.delivered.length, 2);
    assert.match(
      h.delivered[1]?.message.text ?? '',
      /Broken download\n\n\[Image could not be processed\]/,
    );

    const errSend = h.calls.find(c => c.method === 'sendMessage');
    const errText = String(errSend?.body?.text ?? '');
    assert.ok(errText.includes("Couldn't process image:"));
    assert.equal(errText.includes(BOT_TOKEN), false);
    assert.equal(errSend?.body?.message_thread_id, 506);
    assert.deepEqual(errSend?.body?.reply_parameters, {
      message_id: 96,
      allow_sending_without_reply: true,
    });
  } finally {
    h.bridge.stop();
  }
});

test('inbound large image is downscaled via ImageCodec before attaching to the bot thread', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'n8n-loop-tg-img-'));
  const bigPng = new Uint8Array(600 * 1024);
  bigPng.set(SAMPLE_PNG, 0);
  const downscaledJpeg = Buffer.from(SAMPLE_JPEG);

  const downscaleCalls: Array<{
    inputBytes: number;
    mediaType: string;
    edge: number;
    maxBytes: number;
  }> = [];

  const mockImages: ImageCodec = {
    async downscale(bytes, mediaType, fit) {
      downscaleCalls.push({
        inputBytes: bytes.length,
        mediaType,
        edge: fit.edge,
        maxBytes: fit.maxBytes,
      });

      return {bytes: downscaledJpeg, mediaType: 'image/jpeg'};
    },
    dataUrl: async () => null,
  };

  const h = await makeHarness(
    {
      onGetFile: () => ({
        status: 200,
        body: {
          ok: true,
          result: {
            file_id: 'big_doc',
            file_unique_id: 'u_big_doc',
            file_size: bigPng.byteLength,
            file_path: 'documents/big_screenshot.png',
          },
        },
      }),
      onDownloadFile: () => ({status: 200, body: bigPng}),
    },
    {
      saveAttachment: (threadId, input) =>
        saveAttachment(join(tmpDir, threadId), input, mockImages),
    },
  );

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 907,
      message: {
        message_id: 97,
        date: 1_700_000_007,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        document: {
          file_id: 'big_doc',
          file_unique_id: 'u_big_doc',
          file_name: 'big_screenshot.png',
          mime_type: 'image/png',
          file_size: bigPng.byteLength,
        },
        caption: '4K screenshot',
      },
    });

    assert.equal(downscaleCalls.length, 1);
    assert.equal(downscaleCalls[0]?.inputBytes, bigPng.byteLength);
    assert.equal(downscaleCalls[0]?.mediaType, 'image/png');
    assert.equal(downscaleCalls[0]?.edge, 1568);
    assert.equal(downscaleCalls[0]?.maxBytes, 400 * 1024);

    assert.equal(h.delivered.length, 1);
    const att = h.delivered[0]?.message.attachments[0];
    assert.ok(att);
    assert.equal(att.mediaType, 'image/jpeg');
    assert.equal(att.size, downscaledJpeg.length);
    assert.ok(att.id.endsWith('.jpg'));

    const stored = readFileSync(join(tmpDir, chief.threadId, att.id));
    assert.deepEqual(stored, downscaledJpeg);
  } finally {
    h.bridge.stop();
    rmSync(tmpDir, {recursive: true, force: true});
  }
});

// ---------------------------------------------------------------------------
// Cancelled / failed / interrupted turns, timeouts, and queue resilience
// ---------------------------------------------------------------------------

test('TelegramClient aborts stalled JSON, upload, and download requests on timeout', async () => {
  const hangingFetch: TelegramFetch = (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        'abort',
        () =>
          reject(
            init.signal?.reason ?? new DOMException('Aborted', 'AbortError'),
          ),
        {once: true},
      );
    });

  const client = new TelegramClient({
    fetch: hangingFetch,
    requestTimeoutMs: 30,
    uploadTimeoutMs: 30,
    downloadTimeoutMs: 30,
  });

  await assert.rejects(
    () => client.sendMessage(BOT_TOKEN, {chat_id: 777, text: 'hello'}),
    err =>
      err instanceof TelegramApiError &&
      /timed out after 30ms/i.test(err.message),
  );

  await assert.rejects(
    () =>
      client.sendDocument(BOT_TOKEN, {
        chat_id: 777,
        document: {
          bytes: Buffer.from('<html></html>'),
          filename: 'page.html',
          contentType: 'text/html',
        },
      }),
    err =>
      err instanceof TelegramApiError &&
      /timed out after 30ms/i.test(err.message),
  );

  await assert.rejects(
    () => client.downloadFile(BOT_TOKEN, 'photos/file.jpg'),
    err =>
      err instanceof TelegramApiError &&
      /timed out after 30ms/i.test(err.message),
  );
});

test('cancelled turn cleans up activeTurnReply/typing and notifies originating Telegram topic once', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    // Inbound message in topic 701
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 950,
      message: {
        message_id: 201,
        message_thread_id: 701,
        date: 1_700_000_010,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Do a long task',
      },
    });

    const deliveredText = h.delivered[0]!.message.text;
    const events: CoreEvent[] = [
      {
        sessionId: chief.threadId,
        seq: h.nextSeq(),
        type: 'turn.started',
        text: deliveredText,
      },
      {
        sessionId: chief.threadId,
        seq: h.nextSeq(),
        type: 'assistant.delta',
        text: 'Working on it...',
      },
      {
        sessionId: chief.threadId,
        seq: h.nextSeq(),
        type: 'turn.finished',
        status: 'cancelled',
        usage: {inputTokens: 10, outputTokens: 5},
      },
    ];

    h.threadEvents.set(chief.threadId, events);
    h.bridge.onThreadEvent(chief.threadId, events[0]!);
    h.bridge.onThreadEvent(chief.threadId, events[1]!);
    // In production, ThreadRegistry calls onThreadEvent for turn.finished(cancelled) and skips onTurnFinished.
    h.bridge.onThreadEvent(chief.threadId, events[2]!);
    // Calling onTurnFinished as well must be idempotent (no duplicate notice).
    h.bridge.onTurnFinished(chief.threadId);

    await new Promise(r => setTimeout(r, 30));

    const sent = h.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.body?.message_thread_id, 701);
    assert.equal(
      (sent[0]!.body?.reply_parameters as {message_id?: number})?.message_id,
      201,
    );

    assert.match(String(sent[0]!.body?.text), /Turn was cancelled\./);

    // Next message in a different topic (702) must route cleanly with no stuck state.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 951,
      message: {
        message_id: 202,
        message_thread_id: 702,
        date: 1_700_000_011,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Follow up in topic 702',
      },
    });

    await h.pushUserAndAssistantTurn(
      chief.threadId,
      h.delivered[1]!.message.text,
      'All good in 702',
    );

    const sentAfter = h.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sentAfter.length, 2);
    assert.equal(sentAfter[1]!.body?.message_thread_id, 702);
    assert.match(String(sentAfter[1]!.body?.text), /All good in 702/);
  } finally {
    h.bridge.stop();
  }
});

test('failed and interrupted turns with no reply clean up state and notify Telegram with sanitized error', async () => {
  const h = await makeHarness();

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    // 1. Failed turn with no assistant text and a sensitive token in the error string
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 960,
      message: {
        message_id: 301,
        message_thread_id: 801,
        date: 1_700_000_020,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Run failing step',
      },
    });

    const failEvents: CoreEvent[] = [
      {
        sessionId: chief.threadId,
        seq: 10,
        type: 'turn.started',
        text: h.delivered[0]!.message.text,
      },
      {
        sessionId: chief.threadId,
        seq: 11,
        type: 'turn.finished',
        status: 'failed',
        error: `Upstream HTTP 502 while calling bot${BOT_TOKEN}`,
        usage: {inputTokens: 10, outputTokens: 0},
      },
    ];

    h.threadEvents.set(chief.threadId, failEvents);
    h.bridge.onThreadEvent(chief.threadId, failEvents[0]!);
    h.bridge.onThreadEvent(chief.threadId, failEvents[1]!);
    h.bridge.onTurnFinished(chief.threadId);
    await new Promise(r => setTimeout(r, 30));

    // 2. Interrupted turn with no assistant text in topic 802
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 961,
      message: {
        message_id: 302,
        message_thread_id: 802,
        date: 1_700_000_021,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Run interrupted step',
      },
    });

    const interruptEvents: CoreEvent[] = [
      ...failEvents,
      {
        sessionId: chief.threadId,
        seq: 20,
        type: 'turn.started',
        text: h.delivered[1]!.message.text,
      },
      {
        sessionId: chief.threadId,
        seq: 21,
        type: 'turn.finished',
        status: 'interrupted',
        usage: {inputTokens: 10, outputTokens: 0},
      },
    ];

    h.threadEvents.set(chief.threadId, interruptEvents);
    h.bridge.onThreadEvent(chief.threadId, interruptEvents[2]!);
    h.bridge.onThreadEvent(chief.threadId, interruptEvents[3]!);
    h.bridge.onTurnFinished(chief.threadId);
    await new Promise(r => setTimeout(r, 30));

    const sent = h.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent.length, 2);

    assert.equal(sent[0]!.body?.message_thread_id, 801);
    const failText = String(sent[0]!.body?.text);
    assert.match(failText, /Turn stopped with an error:/);
    assert.match(failText, /Upstream HTTP 502/);
    assert.ok(
      !failText.includes(BOT_TOKEN),
      'error notice must scrub bot token',
    );

    assert.equal(sent[1]!.body?.message_thread_id, 802);
    assert.match(
      String(sent[1]!.body?.text),
      /Turn was interrupted before finishing\./,
    );
  } finally {
    h.bridge.stop();
  }
});

test('expired orphaned entries do not misroute subsequent Telegram turns', async () => {
  let now = Date.now();
  const h = await makeHarness(undefined, {now: () => now});

  try {
    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);

    // Message 1 in topic 901 arrives and is never started as its own turn (e.g. steered/dropped).
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 970,
      message: {
        message_id: 401,
        message_thread_id: 901,
        date: 1_700_000_030,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Steered message in 901',
      },
    });

    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!h.calls.some(c => c.method === 'sendMessage'));
    now += 31 * 60_000;

    // Message 2 in topic 902 arrives and starts its turn.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 971,
      message: {
        message_id: 402,
        message_thread_id: 902,
        date: 1_700_000_031,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Real turn in 902',
      },
    });

    await h.pushUserAndAssistantTurn(
      chief.threadId,
      h.delivered[1]!.message.text,
      'Reply for 902',
    );

    // Message 3 in topic 903 starts with edited text but retains its identity.
    await h.bridge.handleUpdate(BOT_TOKEN, {
      update_id: 972,
      message: {
        message_id: 403,
        message_thread_id: 903,
        date: 1_700_000_032,
        chat: {id: 777, type: 'private'},
        from: {id: 777, is_bot: false, first_name: 'Craig'},
        text: 'Real turn in 903',
      },
    });

    await h.pushUserAndAssistantTurn(
      chief.threadId,
      `${TELEGRAM_INBOUND_PREFIX} (rewritten) Real turn in 903`,
      'Reply for 903',
      h.delivered[2]!.message.intent,
      h.delivered[2]!.message.telegram,
    );

    const sent = h.calls.filter(c => c.method === 'sendMessage');
    assert.equal(sent.length, 2);
    assert.equal(sent[0]!.body?.message_thread_id, 902);
    // Neither turn consumes the orphaned entry for 901.
    assert.equal(sent[1]!.body?.message_thread_id, 903);
  } finally {
    h.bridge.stop();
  }
});

test('TelegramBridge skips stale workspace files from history/status turns and avoids duplicate implicit re-sends across turns', async () => {
  const workspaceDir = mkdtempSync(join(tmpdir(), 'loop-tg-bridge-stale-'));
  let fakeNow = Date.now();

  const h = await makeHarness(undefined, {
    now: () => fakeNow,
    workspaceDirs: () => [{name: 'workspace', path: workspaceDir}],
  });

  try {
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );

    const freshPngBytes = Buffer.concat([tinyPng, Buffer.from('turn-fresh')]);

    const stalePng = join(workspaceDir, 'old-chart.png');
    const staleHtml = join(workspaceDir, 'cutover-runbook.html');
    const freshPng = join(workspaceDir, 'new-chart.png');

    writeFileSync(stalePng, tinyPng);
    writeFileSync(
      staleHtml,
      '<!doctype html><html><body><p>Stale Runbook</p></body></html>',
    );

    const staleDate = new Date(fakeNow - 3_600_000);
    utimesSync(stalePng, staleDate, staleDate);
    utimesSync(staleHtml, staleDate, staleDate);

    const chief = h.bots.save(null, BASE_BOT);
    await h.bridge.connect({token: BOT_TOKEN, ownerUserId: 777});
    await h.bridge.setGeneralBot(chief.id);
    h.calls.length = 0;

    // Turn 1: cold-wake turn reads history/scratchpad/git status and cites stale files in backticks,
    // while also generating `new-chart.png` during the turn.
    const started1: CoreEvent = {
      sessionId: chief.threadId,
      seq: 1,
      type: 'turn.started',
      text: '[From Telegram] Status check',
    };

    h.bridge.onThreadEvent(chief.threadId, started1);

    writeFileSync(freshPng, freshPngBytes);

    const turn1Events: CoreEvent[] = [
      started1,
      {
        sessionId: chief.threadId,
        seq: 2,
        type: 'tool.started',
        callId: 'c-hist',
        tool: 'read_history',
        input: {recent: 10},
      },
      {
        sessionId: chief.threadId,
        seq: 3,
        type: 'tool.finished',
        callId: 'c-hist',
        ok: true,
        summary: 'read history',
        output: 'Earlier turn generated old-chart.png and cutover-runbook.html',
      },
      {
        sessionId: chief.threadId,
        seq: 4,
        type: 'tool.started',
        callId: 'c-pad',
        tool: 'scratchpad',
        input: {action: 'read', pad: 'status-ledger'},
      },
      {
        sessionId: chief.threadId,
        seq: 5,
        type: 'tool.finished',
        callId: 'c-pad',
        ok: true,
        summary: 'read scratchpad',
        output: 'See cutover-runbook.html and old-chart.png',
      },
      {
        sessionId: chief.threadId,
        seq: 6,
        type: 'tool.started',
        callId: 'c-cmd',
        tool: 'run_command',
        input: {command: 'git status && python make_chart.py'},
      },
      {
        sessionId: chief.threadId,
        seq: 7,
        type: 'tool.finished',
        callId: 'c-cmd',
        ok: true,
        summary: 'ran command',
        output: 'M cutover-runbook.html\nold-chart.png\nWrote new-chart.png',
      },
      {
        sessionId: chief.threadId,
        seq: 8,
        type: 'assistant.delta',
        text: 'Reviewed `cutover-runbook.html` and `old-chart.png`; generated `new-chart.png`.',
      },
      {
        sessionId: chief.threadId,
        seq: 9,
        type: 'turn.finished',
        status: 'completed',
        usage: {inputTokens: 20, outputTokens: 20},
      },
    ];

    h.threadEvents.set(chief.threadId, turn1Events);
    await h.bridge.onTurnFinished(chief.threadId);

    const turn1Media = h.calls.filter(
      c => c.method === 'sendPhoto' || c.method === 'sendDocument',
    );

    assert.deepEqual(
      turn1Media.map(c => ({
        method: c.method,
        file: c.body?.photo ?? c.body?.document,
      })),
      [{method: 'sendPhoto', file: 'new-chart.png'}],
    );

    // Turn 2 (500ms later, inside 2s mtime slack): untouched `new-chart.png` cited implicitly is NOT re-sent,
    // whereas explicitly linked `[Runbook](cutover-runbook.html)` IS sent.
    h.calls.length = 0;
    fakeNow = Date.now() + 500;

    const started2: CoreEvent = {
      sessionId: chief.threadId,
      seq: 10,
      type: 'turn.started',
      text: '[From Telegram] Send me the runbook link',
    };

    h.bridge.onThreadEvent(chief.threadId, started2);

    const turn2Events: CoreEvent[] = [
      ...turn1Events,
      started2,
      {
        sessionId: chief.threadId,
        seq: 11,
        type: 'assistant.delta',
        text: 'Kept `new-chart.png` as-is and attached [Runbook](cutover-runbook.html).',
      },
      {
        sessionId: chief.threadId,
        seq: 12,
        type: 'turn.finished',
        status: 'completed',
        usage: {inputTokens: 15, outputTokens: 15},
      },
    ];

    h.threadEvents.set(chief.threadId, turn2Events);
    await h.bridge.onTurnFinished(chief.threadId);

    const turn2Media = h.calls.filter(
      c => c.method === 'sendPhoto' || c.method === 'sendDocument',
    );

    assert.deepEqual(
      turn2Media.map(c => ({
        method: c.method,
        file: c.body?.photo ?? c.body?.document,
      })),
      [{method: 'sendDocument', file: 'cutover-runbook.html'}],
    );
  } finally {
    h.bridge.stop();
    rmSync(workspaceDir, {recursive: true, force: true});
  }
});
