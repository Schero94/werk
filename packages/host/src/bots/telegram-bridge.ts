import {randomBytes, timingSafeEqual} from 'node:crypto';

import type {
  Attachment,
  ClientMsg,
  CoreEvent,
  PendingAction,
  PermissionRule,
} from '@n8n-loop/protocol';
import type {
  BotTelegramConnectInput,
  BotTelegramConnectionState,
  BotTelegramTestResult,
} from '@n8n-loop/protocol/host-api/bots';
import {stripHandoff} from '@n8n-loop/protocol/host-api/bots';
import {runDigest} from '@n8n-loop/protocol/host-api/run-digest';
import type {AppTelegramSettings} from '@n8n-loop/protocol/host-api/types';

import type {
  StoredTelegramSettings,
  StoredUnmappedTopic,
  TelegramLiveStatus,
} from '../stores/settings-store';
import type {OutgoingMessage} from '../threads/message-queue';
import type {StoredBot} from './bots';
import {
  buildTelegramApprovalResponse,
  externalResolutionLabel,
  formatTelegramApprovalCard,
  parseTelegramCallbackData,
} from './telegram-approvals';
import {
  chunkTelegramMessage,
  sanitizeTelegramError,
  TELEGRAM_MAX_FILE_SIZE_BYTES,
  TelegramApiError,
  type TelegramAudio,
  type TelegramCallbackQuery,
  TelegramClient,
  type TelegramDocument,
  type TelegramInlineKeyboardButton,
  type TelegramMessage,
  type TelegramPhotoSize,
  type TelegramSendMessageParams,
  type TelegramUpdate,
  type TelegramVoice,
} from './telegram-client';
import {
  chunkTelegramHtml,
  escapeTelegramHtml,
  extractTelegramLinkButtons,
  markdownToTelegramHtml,
  telegramHtmlToText,
} from './telegram-format';
import {
  extractTelegramTurnMedia,
  type HtmlToPngRenderer,
  MAX_TELEGRAM_MEDIA_PER_TURN,
  type OutboundTelegramMedia,
} from './telegram-media';
import {
  NO_TRANSCRIPTION_PROVIDER_ERROR,
  type TelegramTranscriber,
} from './telegram-transcribe';
import {skippedIn} from './unattended';

/** Prefix prepended to inbound Telegram messages so the bot knows the user is reading on Telegram. */
export const TELEGRAM_INBOUND_PREFIX = '[From Telegram]';

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_LENGTH = 8;
const DEFAULT_POLL_TIMEOUT_S = 25;
const DEFAULT_INITIAL_BACKOFF_MS = 1_000;
const DEFAULT_MAX_BACKOFF_MS = 30_000;
const DEFAULT_TYPING_INTERVAL_MS = 4_000;
const MAX_TOPIC_TITLE_LEN = 128;
const MAX_UNMAPPED_TOPICS = 60;
const MAX_UNMAPPED_RECENT_TURNS = 6;
const MAX_RECENT_TURN_SNIPPET_LEN = 240;
const MAX_STICKY_ROUTES = 200;

const SUPPORTED_INBOUND_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const IMAGE_EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

function normalizeInboundImageMimeType(mimeType?: string): string | undefined {
  if (!mimeType) return undefined;
  const base = mimeType.split(';', 1)[0]?.trim().toLowerCase();
  if (!base) return undefined;
  const canonical = base === 'image/jpg' ? 'image/jpeg' : base;

  return SUPPORTED_INBOUND_IMAGE_MIME_TYPES.has(canonical)
    ? canonical
    : undefined;
}

function imageMimeFromPath(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  const match = /\.[a-z0-9]+$/i.exec(filePath.trim());
  if (!match) return undefined;

  return IMAGE_MIME_BY_EXTENSION[match[0].toLowerCase()];
}

function isInboundImageDocument(
  doc: TelegramDocument | undefined,
): doc is TelegramDocument {
  if (!doc) return false;

  if (doc.mime_type) {
    return normalizeInboundImageMimeType(doc.mime_type) !== undefined;
  }

  return imageMimeFromPath(doc.file_name) !== undefined;
}

function selectTelegramPhoto(
  photos: readonly TelegramPhotoSize[],
): {photo: TelegramPhotoSize} | {oversized: true} {
  const fitting = photos.filter(
    p =>
      p.file_size === undefined || p.file_size <= TELEGRAM_MAX_FILE_SIZE_BYTES,
  );

  if (fitting.length === 0) return {oversized: true};

  let best = fitting[0]!;

  for (let i = 1; i < fitting.length; i += 1) {
    const candidate = fitting[i]!;

    if (candidate.file_size !== undefined && best.file_size !== undefined) {
      if (candidate.file_size >= best.file_size) best = candidate;
    } else if (candidate.width * candidate.height >= best.width * best.height) {
      best = candidate;
    }
  }

  return {photo: best};
}

function inferInboundImageMimeType(
  bytes: Uint8Array,
  filePath?: string,
  declaredMimeType?: string,
): string {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }

  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return (
    normalizeInboundImageMimeType(declaredMimeType) ??
    imageMimeFromPath(filePath) ??
    'image/jpeg'
  );
}

function deriveInboundImageFileName(
  mediaType: string,
  declaredFileName?: string,
  filePath?: string,
  fallbackBase = 'telegram-image',
): string {
  const raw = declaredFileName?.trim() || filePath?.split('/').pop()?.trim();
  const ext = IMAGE_EXTENSION_BY_MIME[mediaType] ?? '.jpg';

  if (!raw) return `${fallbackBase}${ext}`;
  if (/\.[a-z0-9]{1,10}$/i.test(raw)) return raw;

  return `${raw}${ext}`;
}

export interface AppTelegramTokenStore {
  has(): boolean;
  get(): string | undefined;
  set(token: string | null): void;
}

export interface TelegramBridgeDeps {
  /** App-level encrypted BotFather token. */
  token: AppTelegramTokenStore;
  /** Reads persisted app-level Telegram settings. */
  getSettings(): StoredTelegramSettings | undefined;
  /** Atomically updates persisted app-level Telegram settings. */
  updateSettings(
    updater: (
      current: StoredTelegramSettings | undefined,
    ) => StoredTelegramSettings | undefined,
  ): StoredTelegramSettings | undefined;
  /** Returns the public AppTelegramSettings snapshot (including live status). */
  publicSettings(): AppTelegramSettings;
  allBots(): readonly StoredBot[];
  getBot(botId: string): StoredBot | undefined;
  botOfThread(threadId: string): StoredBot | undefined;
  /** Updates a bot's `showInTelegram` flag in the bot store. */
  setBotShowInTelegram(botId: string, showInTelegram: boolean): StoredBot;
  /** Resolves the bot that owns a thread (either the bot's own conversation or a child thread it started/owns). */
  threadOwner?(
    threadId: string,
  ): {bot: StoredBot; threadTitle?: string} | undefined;
  /** Sends an `approval.respond` ClientMsg into a thread's session (same path as the desktop UI). */
  respondApproval?(
    threadId: string,
    msg: Extract<ClientMsg, {type: 'approval.respond'}>,
  ): void | Promise<void>;
  deliver(threadId: string, message: OutgoingMessage): void;
  /** Saves an inbound attachment (e.g. a Telegram photo) into a thread's attachment store. */
  saveAttachment?(
    threadId: string,
    input: {name: string; mediaType: string; data: Uint8Array<ArrayBuffer>},
  ): Promise<Attachment>;
  events(threadId: string): readonly CoreEvent[];
  running(threadId: string): boolean;
  /** Pushes updated app settings to connected clients. */
  settingsChanged(): void;
  /** Pushes updated bots list to connected clients. */
  botsChanged(): void;
  client?: TelegramClient;
  transcribe?: TelegramTranscriber;
  /** Optional headless HTML-to-PNG renderer for `show_page` diagrams and `show_view` visual cards. */
  renderHtmlToPng?: HtmlToPngRenderer;
  /** Resolves workspace directories for a thread so relative media paths can be located. */
  workspaceDirs?(threadId: string): readonly string[];
  /** Resolves the thread's saved previews directory so `show_page` `dir` mode pages can be located. */
  previewsDir?(threadId: string): string | undefined;
  /** Maximum media attachments sent per bot turn (default: 5). */
  maxMediaPerTurn?: number;
  pollTimeoutSec?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  typingIntervalMs?: number;
  now?: () => number;
}

interface InboundTarget {
  bot: StoredBot;
  mapped: boolean;
}

interface PollerRuntime {
  abort: AbortController;
  state: BotTelegramConnectionState;
  lastError?: string;
  offset?: number;
}

interface PendingTelegramApproval {
  token: string;
  botId: string;
  threadId: string;
  requestId: string;
  chatId: number;
  messageId?: number;
  messageThreadId?: number;
  baseHtml: string;
  action: PendingAction;
  suggest?: PermissionRule[];
  resolved: boolean;
  resolving: boolean;
}

interface QueuedTelegramReply {
  text: string;
  replyToMessageId?: number;
  messageThreadId?: number;
  unmappedTopicId?: number;
  enqueuedAt?: number;
}

interface ActiveTurnReply {
  turnSeq: number;
  fromTelegram: boolean;
  startedAt?: number;
  sticky?: boolean;
  botHandoff?: boolean;
  finished?: boolean;
  replyToMessageId?: number;
  messageThreadId?: number;
  unmappedTopicId?: number;
}

function stickyRouteKey(
  callerId: string,
  kind: 'bot' | 'thread',
  targetId: string,
): string {
  return `${callerId}:${kind}:${targetId}`;
}

interface StickyOrigin {
  callerBotId: string;
  topicId: number | undefined;
  unmappedTopicId?: number;
}

/** Returns true when a turn's user prompt originated from Telegram (General or a topic). */
function isTelegramInbound(text: string): boolean {
  return (
    text.startsWith(TELEGRAM_INBOUND_PREFIX) ||
    text.startsWith('[From Telegram · ')
  );
}

/** Builds the inbound prefix for a Telegram message, including topic context when in an unmapped topic. */
function formatTelegramInboundPrefix(
  topicId?: number,
  topicTitle?: string,
): string {
  if (topicId === undefined) return TELEGRAM_INBOUND_PREFIX;

  const cleanTitle = topicTitle?.replace(/[\]\n"]/g, ' ').trim();
  if (cleanTitle) return `[From Telegram · Topic "${cleanTitle}"]`;

  return `[From Telegram · Topic #${topicId}]`;
}

/** Derives a concise, Telegram-valid forum topic title (1-128 chars) from a bot name or string. */
function deriveTopicTitle(raw: string, fallback = 'Chat'): string {
  const cleaned = stripHandoff(raw)
    .replace(/^[#>*\-\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  const source = cleaned || fallback.replace(/\s+/g, ' ').trim() || 'Chat';
  if (source.length <= MAX_TOPIC_TITLE_LEN) return source;

  const slice = source.slice(0, MAX_TOPIC_TITLE_LEN - 1);
  const space = slice.lastIndexOf(' ');
  const cut =
    space >= Math.floor(MAX_TOPIC_TITLE_LEN * 0.5) ? space : slice.length;

  return `${slice.slice(0, cut).trimEnd()}…`;
}

function truncateSnippet(
  text: string,
  maxLen = MAX_RECENT_TURN_SNIPPET_LEN,
): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;

  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function isTopicUnavailableError(err: unknown): boolean {
  if (!(err instanceof TelegramApiError)) return false;

  return /message thread not found|topic_deleted|topic_closed|not a forum|topics/i.test(
    err.message,
  );
}

/** Cryptographically random, unambiguous 8-character one-time pairing code. */
function generatePairingCode(): string {
  const bytes = randomBytes(PAIRING_CODE_LENGTH);
  let out = '';

  for (const byte of bytes) {
    out += PAIRING_ALPHABET[byte % PAIRING_ALPHABET.length];
  }

  return out;
}

function codesMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected.trim().toUpperCase(), 'utf8');
  const b = Buffer.from(actual.trim().toUpperCase(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;

  return timingSafeEqual(a, b);
}

function displayName(
  from: NonNullable<TelegramMessage['from']>,
): string | undefined {
  const name = [from.first_name, from.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();

  return name || undefined;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();

  return new Promise(resolve => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };

    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    timer.unref?.();

    signal.addEventListener('abort', onAbort, {once: true});
  });
}

function normalizeIncomingTopicId(msg: TelegramMessage): number | undefined {
  return msg.message_thread_id !== undefined && msg.message_thread_id > 1
    ? msg.message_thread_id
    : undefined;
}

/**
 * Shared app-level Telegram Bot API bridge using native `fetch` long polling.
 *
 * Maps Loop's bot model onto one Telegram bot:
 * - Bots with "Show in Telegram" maintain one persistent Telegram topic (`botId <-> topicId`) synced with their name.
 * - One designated `generalBotId` ("Controls General") owns Telegram's General topic and handles unmapped topics.
 * - Spawned coding threads stay behind their parent bot (no auto-created topics per thread).
 * - Sticky async routing ensures `[Answer from ...]`, `[Message from ...]`, and child approval cards return to
 *   the originating Telegram topic instead of dropping into General.
 */
const MAX_QUEUED_REPLIES_PER_BOT = 50;
const QUEUED_REPLY_TTL_MS = 30 * 60 * 1000;
const MAX_TURN_ERROR_NOTICE_CHARS = 400;
const MAX_TRACKED_SENT_MEDIA_PER_BOT = 200;

function formatTurnStatusNotice(
  finished: Extract<CoreEvent, {type: 'turn.finished'}>,
  token?: string,
): string | null {
  switch (finished.status) {
    case 'completed':
      return null;
    case 'cancelled':
      return 'Turn was cancelled.';
    case 'interrupted':
      return 'Turn was interrupted before finishing.';
    case 'step-limit':
      return 'Turn stopped after reaching the step limit.';
    case 'context-full':
      return 'Turn stopped because the context window is full.';

    case 'failed': {
      const raw = finished.error?.trim();
      if (!raw) return 'Turn stopped with an error.';
      const clean = sanitizeTelegramError(raw, token).replace(/\s+/g, ' ');
      const detail =
        clean.length > MAX_TURN_ERROR_NOTICE_CHARS
          ? `${clean.slice(0, MAX_TURN_ERROR_NOTICE_CHARS - 1)}…`
          : clean;

      return `Turn stopped with an error: ${detail}`;
    }
  }
}

export class TelegramBridge {
  private readonly client: TelegramClient;
  private readonly pollTimeoutSec: number;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly typingIntervalMs: number;
  private readonly now: () => number;

  private poller?: PollerRuntime;
  /** Per-bot FIFO queue of Telegram inbound messages waiting for their turn to start. */
  private readonly queuedReplies = new Map<string, QueuedTelegramReply[]>();
  /** The currently running turn's Telegram routing metadata, keyed by bot id. */
  private readonly activeTurnReply = new Map<string, ActiveTurnReply>();
  /** Periodic `sendChatAction(typing)` intervals while a bot's turn is running. */
  private readonly typingTimers = new Map<
    string,
    {timer: ReturnType<typeof setInterval>; messageThreadId?: number}
  >();
  /** Serialized outbound delivery queue per bot so multi-chunk replies stay ordered. */
  private readonly outboundQueues = new Map<string, Promise<void>>();
  /** Last turn.started seq whose reply was already sent to Telegram, per bot. */
  private readonly lastSentTurnSeq = new Map<string, number>();
  /** Resolved path -> mtimeMs of local workspace files already sent per bot, preventing implicit duplicate re-sends. */
  private readonly sentFileMediaByBot = new Map<string, Map<string, number>>();
  /** Pending Telegram approval cards indexed by callback short token. */
  private readonly pendingApprovals = new Map<
    string,
    PendingTelegramApproval
  >();
  /** Reverse lookup from approval requestId to callback short token. */
  private readonly approvalTokenByRequestId = new Map<string, string>();
  /** Sticky async routes: `${callerBotId}:bot:${targetBotId}` or `${callerBotId}:thread:${childThreadId}` -> origin. */
  private readonly stickyRoutes = new Map<string, StickyOrigin>();
  /** Origin of a spawned child thread so its approval cards route back to the originating topic. */
  private readonly childThreadOrigin = new Map<string, StickyOrigin>();
  /** Origin of an active bot-to-bot handoff so approvals on a non-Telegram bot can surface in the caller's topic. */
  private readonly botDelegationOrigin = new Map<string, StickyOrigin>();
  /** Last Telegram topic id (or 'general') delivered to each bot, to detect topic switches on the General bot. */
  private readonly lastInboundTopicByBot = new Map<
    string,
    number | 'general'
  >();
  /** In-flight topic creation promises per bot to prevent duplicate topics. */
  private readonly pendingBotTopicCreations = new Map<
    string,
    Promise<number | undefined>
  >();
  private stopped = false;

  constructor(private readonly deps: TelegramBridgeDeps) {
    this.client = deps.client ?? new TelegramClient();
    this.pollTimeoutSec = deps.pollTimeoutSec ?? DEFAULT_POLL_TIMEOUT_S;
    this.initialBackoffMs = deps.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS;
    this.maxBackoffMs = deps.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.typingIntervalMs = deps.typingIntervalMs ?? DEFAULT_TYPING_INTERVAL_MS;
    this.now = deps.now ?? Date.now;
  }

  /** Current live connection status for `SettingsStore.toPublic()`. */
  liveStatus(): TelegramLiveStatus {
    return {
      connectionState: this.poller?.state ?? 'disconnected',
      ...(this.poller?.lastError ? {lastError: this.poller.lastError} : {}),
    };
  }

  start(): void {
    this.stopped = false;

    const tg = this.deps.getSettings();

    if (tg?.enabled && this.deps.token.has()) {
      this.startPoller();
      void this.syncBotTopics();
    }
  }

  /** Stops the shared poller and clears all typing timers cleanly on host shutdown. */
  stop(): void {
    this.stopped = true;
    this.stopPoller();
    this.resetSession();
  }

  private session = 0;
  private mediaAbort = new AbortController();
  private readonly staleTurns = new Set<string>();
  // Routing metadata can expire before the host's FIFO starts the corresponding turn.
  private readonly prunedReplies = new Map<string, number>();
  private readonly staleReplies = new Map<string, number>();

  private resetSession(): void {
    this.session++;
    this.mediaAbort.abort();
    this.mediaAbort = new AbortController();
    for (const botId of this.typingTimers.keys()) this.stopTyping(botId);
    // Thread execution outlives the pairing. Don't fall back to General for old turns.
    for (const botId of this.activeTurnReply.keys()) this.staleTurns.add(botId);

    for (const [botId, queue] of this.queuedReplies) {
      this.staleReplies.set(
        botId,
        (this.staleReplies.get(botId) ?? 0) + queue.length,
      );
    }

    for (const [botId, count] of this.prunedReplies) {
      this.staleReplies.set(botId, (this.staleReplies.get(botId) ?? 0) + count);
    }

    this.prunedReplies.clear();
    this.activeTurnReply.clear();
    this.queuedReplies.clear();
    this.outboundQueues.clear();
    this.pendingBotTopicCreations.clear();
    this.sentFileMediaByBot.clear();
    this.stickyRoutes.clear();
    this.childThreadOrigin.clear();
    this.botDelegationOrigin.clear();
    this.lastInboundTopicByBot.clear();
    this.pendingApprovals.clear();
    this.approvalTokenByRequestId.clear();
  }

  private withoutOwner(prev: StoredTelegramSettings): StoredTelegramSettings {
    this.resetSession();
    const {enabled, botUsername, messagingPrompt, generalBotId} = prev;

    return {enabled, botUsername, messagingPrompt, generalBotId};
  }

  /** Tests a candidate token (or the saved encrypted token) via `getMe` without altering polling. */
  async test(candidateToken?: string): Promise<BotTelegramTestResult> {
    const token = candidateToken?.trim() || this.deps.token.get();

    if (!token) {
      return {ok: false, error: 'No BotFather token saved for Telegram.'};
    }

    try {
      const me = await this.client.getMe(token);

      return {
        ok: true,
        ...(me.username && {botUsername: me.username}),
        ...(me.first_name && {botName: me.first_name}),
      };
    } catch (err) {
      return {ok: false, error: sanitizeTelegramError(err, token)};
    }
  }

  /** Validates the token via `getMe`, stores it encrypted, generates a pairing code if unpaired, and starts polling. */
  async connect(input: BotTelegramConnectInput): Promise<AppTelegramSettings> {
    const session = this.session;
    const saved = this.deps.token.get();
    const candidate = input.token?.trim();
    const token = candidate || saved;

    if (!token) {
      throw new Error('Enter a Telegram BotFather token to connect.');
    }

    let me;

    try {
      me = await this.client.getMe(token);
    } catch (err) {
      throw new Error(sanitizeTelegramError(err, token));
    }

    if (session !== this.session)
      throw new Error('Telegram connection changed.');
    if (candidate) this.deps.token.set(candidate);

    let prev = this.deps.getSettings() ?? {enabled: false};
    const ownerUserId =
      input.ownerUserId ?? (saved === token ? prev.ownerUserId : undefined);

    if (saved !== token || prev.ownerUserId !== ownerUserId)
      prev = this.withoutOwner(prev);
    const ownerChatId =
      ownerUserId === undefined ? undefined : (prev.ownerChatId ?? ownerUserId);

    const needsPairing = ownerUserId === undefined;
    const pairingCode = needsPairing
      ? prev.pairingCode || generatePairingCode()
      : undefined;

    const pairingCodeCreatedAt = needsPairing
      ? (prev.pairingCodeCreatedAt ?? this.now())
      : undefined;

    this.deps.updateSettings(() => ({
      ...prev,
      enabled: true,
      botUsername: me.username,
      ownerUserId,
      ownerChatId,
      pairingCode,
      pairingCodeCreatedAt,
      generalBotId: prev.generalBotId ?? null,
    }));

    this.startPoller(true);
    this.deps.settingsChanged();

    if (ownerChatId !== undefined) {
      void this.syncBotTopics();
    }

    return this.deps.publicSettings();
  }

  /** Stops the shared poller, disables the bridge, and optionally removes the saved token. */
  disconnect(removeToken = false): void {
    this.stopPoller();

    if (removeToken) this.deps.token.set(null);
    this.resetSession();
    this.deps.updateSettings(
      prev =>
        prev && {
          ...(removeToken
            ? {
                generalBotId: prev.generalBotId,
                messagingPrompt: prev.messagingPrompt,
              }
            : prev),
          enabled: false,
        },
    );

    this.deps.settingsChanged();
  }

  /** Generates a fresh one-time pairing code for the unpaired shared Telegram bot. */
  refreshPairingCode(): AppTelegramSettings {
    const prev = this.deps.getSettings();

    if (!prev) {
      throw new Error('Telegram is not connected.');
    }

    if (prev.ownerUserId !== undefined) {
      throw new Error('Telegram is already paired. Unpair it first.');
    }

    this.deps.updateSettings(() => ({
      ...prev,
      pairingCode: generatePairingCode(),
      pairingCodeCreatedAt: this.now(),
    }));

    this.deps.settingsChanged();

    return this.deps.publicSettings();
  }

  /** Sets an explicit owner Telegram user ID, or passes `null` to unpair and issue a new pairing code. */
  setOwner(ownerUserId: number | null): AppTelegramSettings {
    const prev = this.deps.getSettings() ?? {enabled: false};
    const base =
      prev.ownerUserId === ownerUserId ? prev : this.withoutOwner(prev);

    this.deps.updateSettings(() =>
      ownerUserId === null
        ? {
            ...base,
            ...(base.enabled && {
              pairingCode: generatePairingCode(),
              pairingCodeCreatedAt: this.now(),
            }),
          }
        : {
            ...base,
            ownerUserId,
            ownerChatId: base.ownerChatId ?? ownerUserId,
            pairingCode: undefined,
            pairingCodeCreatedAt: undefined,
          },
    );

    if (ownerUserId !== null) void this.syncBotTopics();

    this.deps.settingsChanged();

    return this.deps.publicSettings();
  }

  /** Sets the default app-level Telegram messaging prompt, or passes `null`/blank to reset to the default. */
  setMessagingPrompt(prompt: string | null): AppTelegramSettings {
    const trimmed = prompt?.trim() || undefined;
    const prev = this.deps.getSettings() ?? {enabled: false};

    this.deps.updateSettings(() => {
      const next: StoredTelegramSettings = {...prev};
      if (trimmed) next.messagingPrompt = trimmed;
      else delete next.messagingPrompt;

      return next;
    });

    this.deps.settingsChanged();

    return this.deps.publicSettings();
  }

  /** Assigns which bot owns Telegram's General topic (and receives unmapped topics), or `null` to clear. */
  setGeneralBot(botId: string | null): AppTelegramSettings {
    if (botId !== null && !this.deps.getBot(botId)) {
      throw new Error('Bot not found.');
    }

    const prev = this.deps.getSettings() ?? {enabled: false};
    this.deps.updateSettings(() => ({
      ...prev,
      generalBotId: botId,
    }));

    this.deps.settingsChanged();
    this.deps.botsChanged();

    return this.deps.publicSettings();
  }

  /**
   * Toggles "Show in Telegram" for a bot:
   * - Enabling persists `showInTelegram: true` and creates a persistent Telegram topic if paired.
   * - Disabling persists `showInTelegram: false` and unlinks `botId <-> topicId` cleanly without deleting the bot.
   */
  async setBotShowInTelegram(
    botId: string,
    showInTelegram: boolean,
  ): Promise<StoredBot> {
    const bot = this.deps.setBotShowInTelegram(botId, showInTelegram);

    if (showInTelegram) {
      await this.ensureBotTopic(bot);
    } else {
      this.unlinkBotTopic(botId, false);
    }

    return this.deps.getBot(botId) ?? bot;
  }

  /**
   * Syncs a bot's persistent Telegram topic when the bot is saved/renamed:
   * - If `showInTelegram` is enabled and a topic exists and the name changed, calls `editForumTopic`.
   * - If `showInTelegram` is enabled and no topic exists yet, creates one if paired.
   * - If `showInTelegram` is disabled and a topic mapping exists, unlinks it cleanly.
   */
  async onBotUpdated(bot: StoredBot, previousName?: string): Promise<void> {
    const existingTopicId = this.getBotTopicId(bot.id);

    if (!bot.showInTelegram) {
      if (existingTopicId !== undefined) {
        this.unlinkBotTopic(bot.id, false);
      }

      return;
    }

    const target = this.pairedTarget();
    if (!target) return;

    if (existingTopicId === undefined) {
      await this.ensureBotTopic(bot);

      return;
    }

    if (previousName !== undefined && previousName !== bot.name) {
      const session = this.session;

      try {
        await this.client.editForumTopic(target.token, {
          chat_id: target.chatId,
          message_thread_id: existingTopicId,
          name: deriveTopicTitle(bot.name, 'Bot'),
        });
      } catch (err) {
        if (session !== this.session) return;

        if (isTopicUnavailableError(err)) {
          this.unlinkBotTopic(bot.id, true);
        } else {
          console.error(
            '[telegram] failed to rename bot topic:',
            sanitizeTelegramError(err, target.token),
          );
        }
      }
    }
  }

  /** Cleans up Telegram mappings and in-memory state when a bot is deleted. */
  removeBot(botId: string): void {
    this.stopTyping(botId);
    this.queuedReplies.delete(botId);
    this.prunedReplies.delete(botId);
    this.staleReplies.delete(botId);
    this.staleTurns.delete(botId);
    this.activeTurnReply.delete(botId);
    this.outboundQueues.delete(botId);
    this.lastSentTurnSeq.delete(botId);
    this.sentFileMediaByBot.delete(botId);
    this.lastInboundTopicByBot.delete(botId);
    this.botDelegationOrigin.delete(botId);

    for (const [key] of this.stickyRoutes) {
      if (key.startsWith(`${botId}:`) || key.endsWith(`:bot:${botId}`)) {
        this.stickyRoutes.delete(key);
      }
    }

    for (const [threadId, origin] of this.childThreadOrigin) {
      if (origin.callerBotId === botId) {
        this.childThreadOrigin.delete(threadId);
      }
    }

    for (const [token, pending] of this.pendingApprovals) {
      if (pending.botId === botId) {
        this.pendingApprovals.delete(token);
        this.approvalTokenByRequestId.delete(pending.requestId);
      }
    }

    const prev = this.deps.getSettings();
    if (!prev) return;

    const hadTopic = Boolean(prev.botTopics && botId in prev.botTopics);
    const wasGeneral = prev.generalBotId === botId;
    if (!hadTopic && !wasGeneral) return;

    this.deps.updateSettings(current => {
      if (!current) return current;
      const next: StoredTelegramSettings = {...current};

      if (current.botTopics && botId in current.botTopics) {
        const rest = {...current.botTopics};
        delete rest[botId];
        if (Object.keys(rest).length > 0) next.botTopics = rest;
        else delete next.botTopics;
      }

      if (current.generalBotId === botId) {
        next.generalBotId = null;
      }

      return next;
    });

    this.deps.settingsChanged();
  }

  /**
   * Records a sticky async route when `callerBotId` delegates to `targetBotId` via `message_bot`.
   * Captures the caller's active Telegram topic so `[Answer from ...]` and any surfaced approvals
   * return to the originating topic instead of dropping into General.
   */
  recordBotDelegation(callerBotId: string, targetBotId: string): void {
    const origin = this.currentOriginForBot(callerBotId);
    if (!origin) return;

    const key = stickyRouteKey(callerBotId, 'bot', targetBotId);
    this.setStickyRoute(key, origin);
    this.botDelegationOrigin.set(targetBotId, origin);
  }

  /**
   * Records a sticky async route when `callerBotId` starts or messages a child thread via `loop_threads`.
   * Captures the caller's active Telegram topic so `[Message from ...]` and child thread approval cards
   * return to the originating topic instead of dropping into General.
   */
  recordThreadDelegation(callerBotId: string, childThreadId: string): void {
    const origin = this.currentOriginForBot(callerBotId);
    if (!origin) return;

    const key = stickyRouteKey(callerBotId, 'thread', childThreadId);
    this.setStickyRoute(key, origin);
    this.childThreadOrigin.set(childThreadId, origin);
  }

  private currentOriginForBot(botId: string): StickyOrigin | undefined {
    const active = this.activeTurnReply.get(botId);

    if (active) {
      return {
        callerBotId: botId,
        topicId: active.messageThreadId,
        ...(active.unmappedTopicId !== undefined && {
          unmappedTopicId: active.unmappedTopicId,
        }),
      };
    }

    const mapped = this.getBotTopicId(botId);

    if (mapped !== undefined) {
      return {callerBotId: botId, topicId: mapped};
    }

    const tg = this.deps.getSettings();

    if (tg?.generalBotId === botId) {
      return {callerBotId: botId, topicId: undefined};
    }

    return undefined;
  }

  private setStickyRoute(key: string, origin: StickyOrigin): void {
    this.stickyRoutes.delete(key);
    this.stickyRoutes.set(key, origin);

    while (this.stickyRoutes.size > MAX_STICKY_ROUTES) {
      const oldest = this.stickyRoutes.keys().next().value;
      if (oldest === undefined) break;
      this.stickyRoutes.delete(oldest);
    }
  }

  private getBotTopicId(botId: string): number | undefined {
    return this.deps.getSettings()?.botTopics?.[botId];
  }

  private findBotByTopicId(topicId: number): StoredBot | undefined {
    const botTopics = this.deps.getSettings()?.botTopics;
    if (!botTopics) return undefined;

    for (const [botId, mappedId] of Object.entries(botTopics)) {
      if (mappedId === topicId) {
        return this.deps.getBot(botId);
      }
    }

    return undefined;
  }

  /** Ensures every bot with `showInTelegram: true` has a persistent Telegram topic when paired. */
  async syncBotTopics(): Promise<void> {
    if (!this.pairedTarget()) return;
    const session = this.session;

    for (const bot of this.deps.allBots()) {
      if (session !== this.session) return;

      if (bot.showInTelegram && this.getBotTopicId(bot.id) === undefined) {
        await this.ensureBotTopic(bot);
      }
    }
  }

  private async ensureBotTopic(bot: StoredBot): Promise<number | undefined> {
    const existing = this.getBotTopicId(bot.id);
    if (existing !== undefined) return existing;

    const target = this.pairedTarget();
    if (!target) return undefined;

    const inFlight = this.pendingBotTopicCreations.get(bot.id);
    if (inFlight) return inFlight;

    const session = this.session;
    const promise = (async () => {
      try {
        const created = await this.client.createForumTopic(target.token, {
          chat_id: target.chatId,
          name: deriveTopicTitle(bot.name, 'Bot'),
        });

        if (session !== this.session) return undefined;
        if (!this.deps.getBot(bot.id)?.showInTelegram) return undefined;

        this.deps.updateSettings(current => {
          const base = current ?? {enabled: true};

          return {
            ...base,
            botTopics: {
              ...base.botTopics,
              [bot.id]: created.message_thread_id,
            },
          };
        });

        this.deps.settingsChanged();

        return created.message_thread_id;
      } catch (err) {
        console.error(
          '[telegram] failed to create persistent bot topic:',
          sanitizeTelegramError(err, target.token),
        );

        return undefined;
      } finally {
        if (session === this.session)
          this.pendingBotTopicCreations.delete(bot.id);
      }
    })();

    this.pendingBotTopicCreations.set(bot.id, promise);

    return promise;
  }

  /** Unlinks `botId <-> topicId` cleanly without deleting the bot. Optionally turns off `showInTelegram`. */
  private unlinkBotTopic(botId: string, disableShowInTelegram: boolean): void {
    const prev = this.deps.getSettings();
    const hadMapping = Boolean(prev?.botTopics && botId in prev.botTopics);

    if (hadMapping) {
      this.deps.updateSettings(current => {
        if (!current?.botTopics || !(botId in current.botTopics)) {
          return current;
        }

        const rest = {...current.botTopics};
        delete rest[botId];
        const next: StoredTelegramSettings = {...current};
        if (Object.keys(rest).length > 0) next.botTopics = rest;
        else delete next.botTopics;

        return next;
      });

      this.deps.settingsChanged();
    }

    if (disableShowInTelegram) {
      const bot = this.deps.getBot(botId);

      if (bot?.showInTelegram) {
        this.deps.setBotShowInTelegram(botId, false);
      }
    }
  }

  private getUnmappedTopic(topicId: number): StoredUnmappedTopic | undefined {
    return this.deps.getSettings()?.unmappedTopics?.[String(topicId)];
  }

  private upsertUnmappedTopic(
    topicId: number,
    patch: {
      title?: string;
      turn?: {role: 'user' | 'assistant'; text: string};
    },
  ): StoredUnmappedTopic {
    const now = this.now();
    let saved: StoredUnmappedTopic = {topicId, updatedAt: now};

    this.deps.updateSettings(current => {
      const base = current ?? {enabled: true};
      const existing = base.unmappedTopics?.[String(topicId)];
      const nextTurns = [...(existing?.recentTurns ?? [])];

      if (patch.turn) {
        const snippet = truncateSnippet(patch.turn.text);

        if (snippet) {
          nextTurns.push({role: patch.turn.role, text: snippet, at: now});

          while (nextTurns.length > MAX_UNMAPPED_RECENT_TURNS) {
            nextTurns.shift();
          }
        }
      }

      saved = {
        topicId,
        ...(patch.title
          ? {title: patch.title}
          : existing?.title
            ? {title: existing.title}
            : {}),
        ...(nextTurns.length > 0 ? {recentTurns: nextTurns} : {}),
        updatedAt: now,
      };

      const topics: Record<string, StoredUnmappedTopic> = {
        ...base.unmappedTopics,
        [String(topicId)]: saved,
      };

      const entries = Object.entries(topics);

      if (entries.length > MAX_UNMAPPED_TOPICS) {
        entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
        const drop = entries.length - MAX_UNMAPPED_TOPICS;

        for (let i = 0; i < drop; i += 1) {
          const entry = entries[i];
          if (entry) delete topics[entry[0]];
        }
      }

      return {
        ...base,
        unmappedTopics: topics,
      };
    });

    return saved;
  }

  private removeUnmappedTopic(topicId: number): void {
    const key = String(topicId);
    const prev = this.deps.getSettings();
    if (!prev?.unmappedTopics || !(key in prev.unmappedTopics)) return;

    this.deps.updateSettings(current => {
      if (!current?.unmappedTopics || !(key in current.unmappedTopics)) {
        return current;
      }

      const rest = {...current.unmappedTopics};
      delete rest[key];
      const next: StoredTelegramSettings = {...current};
      if (Object.keys(rest).length > 0) next.unmappedTopics = rest;
      else delete next.unmappedTopics;

      return next;
    });
  }

  private resolveThreadOwner(
    threadId: string,
  ): {bot: StoredBot; threadTitle?: string} | undefined {
    if (this.deps.threadOwner) return this.deps.threadOwner(threadId);
    const bot = this.deps.botOfThread(threadId);

    return bot ? {bot} : undefined;
  }

  private pruneQueuedReplies(botId: string): QueuedTelegramReply[] | undefined {
    const queue = this.queuedReplies.get(botId);
    if (!queue?.length) return undefined;

    const cutoff = this.now() - QUEUED_REPLY_TTL_MS;
    let firstFresh = 0;

    while (
      firstFresh < queue.length &&
      queue[firstFresh]!.enqueuedAt !== undefined &&
      queue[firstFresh]!.enqueuedAt! < cutoff
    ) {
      firstFresh++;
    }

    if (firstFresh > 0) {
      queue.splice(0, firstFresh);
      this.prunedReplies.set(
        botId,
        (this.prunedReplies.get(botId) ?? 0) + firstFresh,
      );
    }

    if (queue.length === 0) {
      this.queuedReplies.delete(botId);

      return undefined;
    }

    return queue;
  }

  private consumeReplyCount(
    counts: Map<string, number>,
    botId: string,
  ): boolean {
    const count = counts.get(botId);
    if (!count) return false;
    if (count === 1) counts.delete(botId);
    else counts.set(botId, count - 1);

    return true;
  }

  private shiftQueuedReply(
    botId: string,
    turnText: string,
  ): QueuedTelegramReply | undefined {
    const queue = this.pruneQueuedReplies(botId);
    if (this.consumeReplyCount(this.prunedReplies, botId)) return undefined;
    if (!queue?.length) return undefined;

    const exactIdx = queue.findIndex(entry => entry.text === turnText);

    // Messages arrive in FIFO order; if a later entry matches this turn, any earlier unmatched entries
    // were steered into a previous turn or dropped, so drop them to prevent stale queue buildup.
    const removed =
      exactIdx >= 0 ? queue.splice(0, exactIdx + 1) : queue.splice(0, 1);

    const entry = removed[removed.length - 1];

    if (queue.length === 0) this.queuedReplies.delete(botId);

    return entry;
  }

  private bindTurnStarted(
    bot: StoredBot,
    event: Extract<CoreEvent, {type: 'turn.started'}>,
  ): ActiveTurnReply {
    const active = this.resolveTurnReply(bot, event, 'live');

    // Backfill delegations only when the request arrives, not during replay.
    if (!active.fromTelegram && event.intent?.kind === 'bot') {
      const key = stickyRouteKey(event.intent.fromId, 'bot', bot.id);

      if (!this.stickyRoutes.has(key)) {
        this.recordBotDelegation(event.intent.fromId, bot.id);
      }

      active.botHandoff = true;
    }

    this.activeTurnReply.set(bot.id, active);

    return active;
  }

  private consumeTurnReply(
    bot: StoredBot,
    started: Extract<CoreEvent, {type: 'turn.started'}>,
  ): ActiveTurnReply {
    const active = this.activeTurnReply.get(bot.id);

    if (active && active.turnSeq === started.seq) {
      this.activeTurnReply.delete(bot.id);

      return active;
    }

    return this.resolveTurnReply(bot, started, 'replay');
  }

  private resolveTurnReply(
    bot: StoredBot,
    started: Extract<CoreEvent, {type: 'turn.started'}>,
    mode: 'live' | 'replay',
  ): ActiveTurnReply {
    const fromTelegram = isTelegramInbound(started.text);
    const queued = fromTelegram
      ? this.shiftQueuedReply(bot.id, started.text)
      : undefined;

    const startedAt =
      started.at ?? (mode === 'live' ? this.now() : queued?.enqueuedAt);

    if (fromTelegram) {
      return {
        turnSeq: started.seq,
        fromTelegram: true,
        ...(startedAt !== undefined && {startedAt}),
        ...(queued?.replyToMessageId !== undefined && {
          replyToMessageId: queued.replyToMessageId,
        }),
        ...(queued?.messageThreadId !== undefined && {
          messageThreadId: queued.messageThreadId,
        }),
        ...(queued?.unmappedTopicId !== undefined && {
          unmappedTopicId: queued.unmappedTopicId,
        }),
      };
    }

    const {intent} = started;

    if (intent?.kind === 'bot-reply' || intent?.kind === 'task-reply') {
      const stickyKey =
        intent.kind === 'bot-reply'
          ? stickyRouteKey(bot.id, 'bot', intent.fromId)
          : stickyRouteKey(bot.id, 'thread', intent.threadId);

      const sticky = this.stickyRoutes.get(stickyKey);

      if (sticky) {
        this.stickyRoutes.delete(stickyKey);

        return {
          turnSeq: started.seq,
          fromTelegram: false,
          ...(startedAt !== undefined && {startedAt}),
          sticky: true,
          ...(sticky.topicId !== undefined && {
            messageThreadId: sticky.topicId,
          }),
          ...(sticky.unmappedTopicId !== undefined && {
            unmappedTopicId: sticky.unmappedTopicId,
          }),
        };
      }
    }

    const mappedTopicId = this.getBotTopicId(bot.id);

    return {
      turnSeq: started.seq,
      fromTelegram: false,
      ...(startedAt !== undefined && {startedAt}),
      ...(mappedTopicId !== undefined && {messageThreadId: mappedTopicId}),
    };
  }

  /** Returns whether this bot should deliver proactive turns (routines/triggers/desktop) to Telegram. */
  private isBotVisibleInTelegram(botId: string): boolean {
    const tg = this.deps.getSettings();
    if (!tg?.enabled || tg.ownerChatId === undefined) return false;
    if (tg.generalBotId === botId) return true;

    return this.getBotTopicId(botId) !== undefined;
  }

  /**
   * Observes live thread events to:
   * - Track per-turn Telegram routing & start typing indicators.
   * - Backfill child thread sticky origins when `intent.kind === 'task'`.
   * - Push approval cards for bot turns and spawned child threads into the right Telegram topic.
   * - Clear Telegram approval buttons when resolved from the desktop UI or cancelled.
   */
  onThreadEvent(threadId: string, event: CoreEvent): void {
    const directBot = this.deps.botOfThread(threadId);

    if (event.type === 'turn.started') {
      if (directBot) {
        if (
          isTelegramInbound(event.text) &&
          this.consumeReplyCount(this.staleReplies, directBot.id)
        ) {
          this.staleTurns.add(directBot.id);

          return;
        }

        this.staleTurns.delete(directBot.id);
        const active = this.bindTurnStarted(directBot, event);

        if (
          active.fromTelegram ||
          active.sticky ||
          (!active.botHandoff && this.isBotVisibleInTelegram(directBot.id))
        ) {
          this.startTyping(directBot.id, active.messageThreadId);
        }
      } else if (event.intent?.kind === 'task') {
        const stickyKey = stickyRouteKey(
          event.intent.fromId,
          'thread',
          threadId,
        );

        if (!this.stickyRoutes.has(stickyKey)) {
          this.recordThreadDelegation(event.intent.fromId, threadId);
        }
      }

      return;
    }

    if (directBot && this.staleTurns.has(directBot.id)) return;

    if (event.type === 'turn.finished') {
      if (directBot) {
        const active = this.activeTurnReply.get(directBot.id);
        if (active) active.finished = true;
        this.stopTyping(directBot.id);
        this.botDelegationOrigin.delete(directBot.id);

        if (event.status === 'cancelled') {
          this.handleCancelledTurnEvent(directBot, threadId, event);
        }
      }

      return;
    }

    if (event.type === 'approval.request') {
      if (directBot) {
        this.stopTyping(directBot.id);
      }

      const owner = this.resolveThreadOwner(threadId);
      if (!owner) return;

      const target = this.pairedTarget();
      if (!target) return;

      const route = this.resolveApprovalRoute(owner.bot, threadId);
      if (!route.deliver) return;

      this.queueApprovalCard({
        bot: owner.bot,
        threadId,
        ...(owner.threadTitle && {threadTitle: owner.threadTitle}),
        target,
        event,
        ...(route.messageThreadId !== undefined && {
          messageThreadId: route.messageThreadId,
        }),
      });

      return;
    }

    if (event.type === 'approval.resolved') {
      if (directBot && this.deps.running(threadId)) {
        const active = this.activeTurnReply.get(directBot.id);

        if (
          active &&
          !active.finished &&
          (active.fromTelegram ||
            active.sticky ||
            (!active.botHandoff && this.isBotVisibleInTelegram(directBot.id)))
        ) {
          this.startTyping(directBot.id, active.messageThreadId);
        }
      }

      const token = this.approvalTokenByRequestId.get(event.requestId);
      if (!token) return;

      const pending = this.pendingApprovals.get(token);
      if (!pending || pending.resolved || pending.resolving) return;

      pending.resolved = true;
      const target = this.pairedTarget();
      if (!target) return;

      this.enqueueOutbound(pending.botId, () =>
        this.markApprovalCardResolved(
          target.token,
          pending,
          externalResolutionLabel(pending.action, event),
        ),
      );
    }
  }

  /** Resolves whether and where (which topic) an approval card should be posted in Telegram. */
  private resolveApprovalRoute(
    bot: StoredBot,
    threadId: string,
  ): {deliver: boolean; messageThreadId?: number} {
    // 1. Spawned child thread: prefer sticky origin from the turn that spawned it.
    if (threadId !== bot.threadId) {
      const origin = this.childThreadOrigin.get(threadId);

      if (origin) {
        return {
          deliver: true,
          ...(origin.topicId !== undefined && {
            messageThreadId: origin.topicId,
          }),
        };
      }

      const mapped = this.getBotTopicId(bot.id);

      if (mapped !== undefined) {
        return {deliver: true, messageThreadId: mapped};
      }

      if (this.deps.getSettings()?.generalBotId === bot.id) {
        return {deliver: true};
      }

      return {deliver: false};
    }

    // 2. Bot's own thread: prefer active turn's topic (Telegram inbound or sticky async callback).
    const active = this.activeTurnReply.get(bot.id);

    if (active && (active.fromTelegram || active.sticky)) {
      return {
        deliver: true,
        ...(active.messageThreadId !== undefined && {
          messageThreadId: active.messageThreadId,
        }),
      };
    }

    // 3. If this bot is currently handling a bot-to-bot handoff from a Telegram turn, route to caller's topic.
    const delegation = this.botDelegationOrigin.get(bot.id);

    if (delegation) {
      return {
        deliver: true,
        ...(delegation.topicId !== undefined && {
          messageThreadId: delegation.topicId,
        }),
      };
    }

    // 4. Bot's own mapped topic.
    const mapped = this.getBotTopicId(bot.id);

    if (mapped !== undefined) {
      return {deliver: true, messageThreadId: mapped};
    }

    // 5. General bot -> General topic.
    if (this.deps.getSettings()?.generalBotId === bot.id) {
      return {deliver: true};
    }

    return {deliver: false};
  }

  private queueApprovalCard(params: {
    bot: StoredBot;
    threadId: string;
    threadTitle?: string;
    target: {token: string; chatId: number};
    event: Extract<CoreEvent, {type: 'approval.request'}>;
    messageThreadId?: number;
  }): void {
    const {bot, threadId, threadTitle, target, event, messageThreadId} = params;
    const reqToken = randomBytes(6).toString('hex');
    const card = formatTelegramApprovalCard({
      botName: bot.name,
      ...(threadTitle && {threadTitle}),
      action: event.action,
      ...(event.suggest && {suggest: event.suggest}),
      token: reqToken,
    });

    const pending: PendingTelegramApproval = {
      token: reqToken,
      botId: bot.id,
      threadId,
      requestId: event.requestId,
      chatId: target.chatId,
      ...(messageThreadId !== undefined && {messageThreadId}),
      baseHtml: card.html,
      action: event.action,
      ...(event.suggest && {suggest: event.suggest}),
      resolved: false,
      resolving: false,
    };

    this.pendingApprovals.set(reqToken, pending);
    this.approvalTokenByRequestId.set(event.requestId, reqToken);
    this.prunePendingApprovals();

    const sendCard = (topicId?: number) =>
      this.client.sendMessage(target.token, {
        chat_id: target.chatId,
        ...(topicId !== undefined && {message_thread_id: topicId}),
        text: card.html,
        parse_mode: 'HTML',
        link_preview_options: {is_disabled: true},
        reply_markup: {inline_keyboard: card.buttons},
      });

    this.enqueueOutbound(bot.id, async () => {
      if (pending.resolved || !this.pendingApprovals.has(reqToken)) return;

      try {
        let sent: TelegramMessage;

        try {
          sent = await sendCard(messageThreadId);
        } catch (err) {
          if (pending.resolved || !this.pendingApprovals.has(reqToken)) return;

          if (messageThreadId !== undefined && isTopicUnavailableError(err)) {
            this.handleUnavailableTopic(messageThreadId);
            pending.messageThreadId = undefined;
            sent = await sendCard(undefined);
          } else {
            throw err;
          }
        }

        pending.messageId = sent.message_id;
      } catch (err) {
        console.error(
          '[telegram] failed to send approval card:',
          sanitizeTelegramError(err, target.token),
        );
      }
    });
  }

  private prunePendingApprovals(): void {
    if (this.pendingApprovals.size <= 100) return;

    for (const [token, pending] of this.pendingApprovals) {
      if (pending.resolved) {
        this.pendingApprovals.delete(token);
        this.approvalTokenByRequestId.delete(pending.requestId);
      }

      if (this.pendingApprovals.size <= 100) break;
    }
  }

  private async markApprovalCardResolved(
    token: string,
    pending: PendingTelegramApproval,
    statusLabel: string,
  ): Promise<void> {
    if (
      pending.messageId === undefined ||
      !this.pendingApprovals.has(pending.token)
    )
      return;

    const updatedHtml = `${pending.baseHtml}\n\n<b>${escapeTelegramHtml(statusLabel)}</b>`;

    try {
      await this.client.editMessageText(token, {
        chat_id: pending.chatId,
        message_id: pending.messageId,
        text: updatedHtml,
        parse_mode: 'HTML',
        link_preview_options: {is_disabled: true},
        reply_markup: {inline_keyboard: []},
      });
    } catch {
      if (!this.pendingApprovals.has(pending.token)) return;

      try {
        await this.client.editMessageReplyMarkup(token, {
          chat_id: pending.chatId,
          message_id: pending.messageId,
          reply_markup: {inline_keyboard: []},
        });
      } catch {
        // Ignore Telegram edit errors (e.g. message deleted or unchanged).
      }
    }
  }

  /**
   * Handles `turn.finished` with `status: 'cancelled'` directly from `onThreadEvent` because
   * `ThreadRegistry` intentionally skips `onTurnFinished` for cancelled turns.
   */
  private handleCancelledTurnEvent(
    bot: StoredBot,
    threadId: string,
    event: Extract<CoreEvent, {type: 'turn.finished'}>,
  ): void {
    const active = this.activeTurnReply.get(bot.id);
    this.activeTurnReply.delete(bot.id);

    const events = this.deps.events(threadId);
    const startIdx = events.findLastIndex(e => e.type === 'turn.started');
    const started = startIdx >= 0 ? events[startIdx] : undefined;

    if (started?.type === 'turn.started' && started.intent?.kind === 'bot') {
      return;
    }

    const turnSeq =
      active?.turnSeq ??
      (started?.type === 'turn.started' ? started.seq : undefined);

    if (turnSeq !== undefined && this.lastSentTurnSeq.get(bot.id) === turnSeq) {
      return;
    }

    const turnReply =
      active ??
      (started?.type === 'turn.started'
        ? this.consumeTurnReply(bot, started)
        : undefined);

    if (!turnReply) return;

    const target = this.pairedTarget();
    if (!target) return;

    const shouldDeliver =
      turnReply.fromTelegram ||
      turnReply.sticky ||
      this.isBotVisibleInTelegram(bot.id);

    if (!shouldDeliver) return;

    if (turnSeq !== undefined) {
      this.lastSentTurnSeq.set(bot.id, turnSeq);
    }

    const notice = formatTurnStatusNotice(event, target.token);
    if (!notice) return;

    const messageThreadId = turnReply.messageThreadId;
    const replyToMessageId = turnReply.fromTelegram
      ? turnReply.replyToMessageId
      : undefined;

    this.enqueueOutbound(bot.id, async () => {
      await this.sendText(target.token, target.chatId, notice, {
        ...(replyToMessageId !== undefined && {replyToMessageId}),
        ...(messageThreadId !== undefined && {messageThreadId}),
      });
    });
  }

  /**
   * Sends a bot's final assistant reply back to the paired Telegram owner when the turn
   * originated from Telegram, arrived via a sticky async route, or belongs to a bot shown in Telegram / General.
   */
  onTurnFinished(threadId: string): Promise<void> | void {
    const bot = this.deps.botOfThread(threadId);
    if (!bot || this.staleTurns.has(bot.id)) return;

    this.stopTyping(bot.id);
    this.botDelegationOrigin.delete(bot.id);

    const events = this.deps.events(threadId);
    const startIdx = events.findLastIndex(e => e.type === 'turn.started');

    if (startIdx === -1) {
      this.activeTurnReply.delete(bot.id);

      return;
    }

    const started = events[startIdx];

    if (started?.type !== 'turn.started') {
      this.activeTurnReply.delete(bot.id);

      return;
    }

    // Internal bot-to-bot handoff requests answer back to the asking bot, not directly to the human owner.
    if (started.intent?.kind === 'bot') {
      this.consumeTurnReply(bot, started);

      return;
    }

    if (this.lastSentTurnSeq.get(bot.id) === started.seq) {
      if (this.activeTurnReply.get(bot.id)?.turnSeq === started.seq) {
        this.activeTurnReply.delete(bot.id);
      }

      return;
    }

    const turnReply = this.consumeTurnReply(bot, started);
    const target = this.pairedTarget();
    if (!target) return;

    const turn = events.slice(startIdx);
    const finished = turn.findLast(e => e.type === 'turn.finished');
    const finishedStatus =
      finished?.type === 'turn.finished' ? finished.status : undefined;

    const statusNotice =
      finished?.type === 'turn.finished'
        ? formatTurnStatusNotice(finished, target.token)
        : null;

    let reply =
      finishedStatus === 'cancelled' ? '' : runDigest(events).answer.trim();

    const hasSuccessfulTool = turn.some(
      e => e.type === 'tool.finished' && e.ok,
    );

    if (!reply) {
      const skipped = skippedIn(turn);

      if (statusNotice) {
        reply = statusNotice;
      } else if (skipped.length > 0) {
        reply = `${bot.name} finished, but skipped unanswered requests: ${skipped.join('; ')}.`;
      } else if (!hasSuccessfulTool) {
        return;
      }
    }

    const shouldDeliver =
      turnReply.fromTelegram ||
      turnReply.sticky ||
      this.isBotVisibleInTelegram(bot.id);

    if (!shouldDeliver) return;

    this.lastSentTurnSeq.set(bot.id, started.seq);

    const messageThreadId = turnReply.messageThreadId;
    const replyToMessageId = turnReply.fromTelegram
      ? turnReply.replyToMessageId
      : undefined;

    // Record assistant reply snippet on unmapped topics so future topic switches stay grounded.
    if (turnReply.unmappedTopicId !== undefined && reply && !statusNotice) {
      this.upsertUnmappedTopic(turnReply.unmappedTopicId, {
        turn: {role: 'assistant', text: reply},
      });
    }

    const workspaceDirs = this.deps.workspaceDirs?.(threadId) ?? [];
    const previewsDir = this.deps.previewsDir?.(threadId);
    const maxMedia = this.deps.maxMediaPerTurn ?? MAX_TELEGRAM_MEDIA_PER_TURN;
    const shouldExtractMedia = finishedStatus !== 'cancelled';
    const turnStartedAtMs = started.at ?? turnReply.startedAt;

    const session = this.session;

    return this.enqueueOutbound(bot.id, async () => {
      let effectiveThreadId = messageThreadId;

      if (reply) {
        effectiveThreadId = await this.sendText(
          target.token,
          target.chatId,
          reply,
          {
            ...(replyToMessageId !== undefined && {replyToMessageId}),
            ...(messageThreadId !== undefined && {messageThreadId}),
            includeLinkButtons: !statusNotice,
          },
        );
      }

      if (!shouldExtractMedia || session !== this.session) return;

      // Extract and deliver outbound visual media without ever blocking or breaking the text reply.
      try {
        const previouslySentFiles = this.sentFileMediaByBot.get(bot.id);
        const media = await extractTelegramTurnMedia(turn, reply, {
          workspaceDirs,
          ...(previewsDir && {previewsDir}),
          ...(this.deps.renderHtmlToPng && {
            renderHtmlToPng: this.deps.renderHtmlToPng,
          }),
          maxItems: maxMedia,
          ...(turnStartedAtMs !== undefined && {turnStartedAtMs}),
          ...(previouslySentFiles && {previouslySentFiles}),
        });

        if (media.length > 0 && session === this.session) {
          await this.sendMediaItems(target.token, target.chatId, media, {
            botId: bot.id,
            ...(effectiveThreadId !== undefined && {
              messageThreadId: effectiveThreadId,
            }),
            ...(!reply && replyToMessageId !== undefined && {replyToMessageId}),
          });
        }
      } catch (err) {
        console.error(
          '[telegram] failed to extract or deliver outbound media:',
          sanitizeTelegramError(err, target.token),
        );
      }
    });
  }

  private pairedTarget(): {token: string; chatId: number} | undefined {
    const tg = this.deps.getSettings();
    if (
      this.stopped ||
      !tg?.enabled ||
      tg.ownerUserId === undefined ||
      tg.ownerChatId === undefined
    )
      return undefined;
    const token = this.deps.token.get();
    if (!token) return undefined;

    return {token, chatId: tg.ownerChatId};
  }

  private startTyping(botId: string, messageThreadId?: number): void {
    const target = this.pairedTarget();
    if (!target) return;

    const existing = this.typingTimers.get(botId);

    if (existing && existing.messageThreadId === messageThreadId) {
      return;
    }

    this.stopTyping(botId);

    const sendOnce = () => {
      const live = this.pairedTarget();

      if (!live) {
        this.stopTyping(botId);

        return;
      }

      const topicId =
        messageThreadId ?? this.activeTurnReply.get(botId)?.messageThreadId;

      void this.client
        .sendChatAction(live.token, {
          chat_id: live.chatId,
          action: 'typing',
          ...(topicId !== undefined && {message_thread_id: topicId}),
        })
        .catch(() => {});
    };

    sendOnce();
    const timer = setInterval(sendOnce, this.typingIntervalMs);
    timer.unref?.();
    this.typingTimers.set(botId, {
      timer,
      ...(messageThreadId !== undefined && {messageThreadId}),
    });
  }

  private stopTyping(botId: string): void {
    const entry = this.typingTimers.get(botId);
    if (!entry) return;
    clearInterval(entry.timer);
    this.typingTimers.delete(botId);
  }

  private handleUnavailableTopic(topicId: number): void {
    const mappedBot = this.findBotByTopicId(topicId);

    if (mappedBot) {
      this.unlinkBotTopic(mappedBot.id, true);
    } else {
      this.removeUnmappedTopic(topicId);
    }
  }

  private async sendText(
    token: string,
    chatId: number,
    markdown: string,
    options?: {
      replyToMessageId?: number;
      messageThreadId?: number;
      includeLinkButtons?: boolean;
      inlineKeyboard?: TelegramInlineKeyboardButton[][];
    },
  ): Promise<number | undefined> {
    const session = this.session;
    const html = markdownToTelegramHtml(markdown);
    const htmlChunks = chunkTelegramHtml(html);
    let activeThreadId = options?.messageThreadId;
    if (htmlChunks.length === 0) return activeThreadId;

    const keyboard =
      options?.inlineKeyboard ??
      (options?.includeLinkButtons
        ? extractTelegramLinkButtons(markdown)
        : undefined);

    const signal = this.poller?.abort.signal;

    const send = async (params: TelegramSendMessageParams) => {
      try {
        await this.client.sendMessage(token, params, signal);
      } catch (err) {
        if (
          !(err instanceof TelegramApiError) ||
          err.statusCode !== 429 ||
          err.retryAfter === undefined ||
          !signal
        )
          throw err;
        // Retry only the rejected chunk, once, and never across pairings.
        await sleep(err.retryAfter * 1000, signal);

        if (!signal.aborted && session === this.session) {
          await this.client.sendMessage(token, params, signal);
        }
      }
    };

    const buildParams = (
      chunk: string,
      index: number,
      total: number,
      parseMode?: 'HTML',
    ): TelegramSendMessageParams => ({
      chat_id: chatId,
      ...(activeThreadId !== undefined && {message_thread_id: activeThreadId}),
      text: chunk,
      ...(parseMode && {parse_mode: parseMode}),
      link_preview_options: {is_disabled: true},
      ...(index === 0 &&
        options?.replyToMessageId !== undefined && {
          reply_parameters: {
            message_id: options.replyToMessageId,
            allow_sending_without_reply: true,
          },
        }),
      ...(parseMode &&
        index === total - 1 &&
        keyboard && {reply_markup: {inline_keyboard: keyboard}}),
    });

    for (let i = 0; i < htmlChunks.length; i += 1) {
      if (session !== this.session) return;
      const chunk = htmlChunks[i];
      if (!chunk) continue;

      try {
        await send(buildParams(chunk, i, htmlChunks.length, 'HTML'));
      } catch (err) {
        if (session !== this.session) return;
        let sendErr: unknown = err;

        if (activeThreadId !== undefined && isTopicUnavailableError(sendErr)) {
          this.handleUnavailableTopic(activeThreadId);
          activeThreadId = undefined;

          try {
            await send(buildParams(chunk, i, htmlChunks.length, 'HTML'));

            continue;
          } catch (retryErr) {
            sendErr = retryErr;
          }
        }

        if (sendErr instanceof TelegramApiError && sendErr.statusCode === 400) {
          const plainChunks = chunkTelegramMessage(telegramHtmlToText(chunk));

          for (let j = 0; j < plainChunks.length; j += 1) {
            if (session !== this.session) return;
            const plain = plainChunks[j];
            if (!plain) continue;

            try {
              await send(buildParams(plain, i + j, htmlChunks.length));
            } catch (fallbackErr) {
              console.error(
                '[telegram] failed to send plain-text fallback message:',
                sanitizeTelegramError(fallbackErr, token),
              );

              return activeThreadId;
            }
          }

          continue;
        }

        console.error(
          '[telegram] failed to send message:',
          sanitizeTelegramError(sendErr, token),
        );

        return activeThreadId;
      }
    }

    return activeThreadId;
  }

  private recordSentFileMedia(
    botId: string,
    sourcePath: string,
    mtimeMs: number,
  ): void {
    let sent = this.sentFileMediaByBot.get(botId);

    if (!sent) {
      sent = new Map<string, number>();
      this.sentFileMediaByBot.set(botId, sent);
    }

    sent.delete(sourcePath);
    sent.set(sourcePath, mtimeMs);

    while (sent.size > MAX_TRACKED_SENT_MEDIA_PER_BOT) {
      const oldest = sent.keys().next().value;
      if (oldest === undefined) break;
      sent.delete(oldest);
    }
  }

  private async sendMediaItems(
    token: string,
    chatId: number,
    media: readonly OutboundTelegramMedia[],
    options?: {
      botId?: string;
      replyToMessageId?: number;
      messageThreadId?: number;
    },
  ): Promise<void> {
    let activeThreadId = options?.messageThreadId;

    const session = this.session;

    for (let i = 0; i < media.length; i += 1) {
      if (session !== this.session) return;
      const item = media[i];
      if (!item) continue;

      const markDelivered = () => {
        if (session !== this.session) return;

        if (
          options?.botId &&
          item.sourcePath !== undefined &&
          item.sourceMtimeMs !== undefined
        ) {
          this.recordSentFileMedia(
            options.botId,
            item.sourcePath,
            item.sourceMtimeMs,
          );
        }
      };

      const captionHtml = item.caption
        ? markdownToTelegramHtml(item.caption)
        : undefined;

      const sendOne = (topicId?: number) => {
        const common = {
          chat_id: chatId,
          ...(topicId !== undefined && {message_thread_id: topicId}),
          ...(captionHtml && {
            caption: captionHtml,
            parse_mode: 'HTML' as const,
          }),
          ...(i === 0 &&
            options?.replyToMessageId !== undefined && {
              reply_parameters: {
                message_id: options.replyToMessageId,
                allow_sending_without_reply: true,
              },
            }),
        };

        const file = {
          bytes: item.bytes,
          filename: item.filename,
          contentType: item.contentType,
        };

        switch (item.kind) {
          case 'photo':
            return this.client.sendPhoto(token, {...common, photo: file});
          case 'video':
            return this.client.sendVideo(token, {
              ...common,
              video: file,
              supports_streaming: true,
            });
          case 'audio':
            return this.client.sendAudio(token, {...common, audio: file});
          case 'document':
            return this.client.sendDocument(token, {...common, document: file});
        }
      };

      try {
        await sendOne(activeThreadId);
        markDelivered();
      } catch (err) {
        if (session !== this.session) return;

        if (activeThreadId !== undefined && isTopicUnavailableError(err)) {
          this.handleUnavailableTopic(activeThreadId);
          activeThreadId = undefined;

          try {
            await sendOne(undefined);
            markDelivered();
            continue;
          } catch (retryErr) {
            console.error(
              '[telegram] failed to send media fallback:',
              sanitizeTelegramError(retryErr, token),
            );

            continue;
          }
        }

        console.error(
          '[telegram] failed to send media:',
          sanitizeTelegramError(err, token),
        );
      }
    }
  }

  private startPoller(alreadyVerified = false): void {
    this.stopPoller();
    if (this.stopped) return;

    const runtime: PollerRuntime = {
      abort: new AbortController(),
      state: alreadyVerified ? 'connected' : 'connecting',
    };

    this.poller = runtime;
    this.deps.settingsChanged();
    void this.pollLoop(runtime);
  }

  private stopPoller(): void {
    if (!this.poller) return;
    this.poller.abort.abort();
    this.poller = undefined;
  }

  private async pollLoop(runtime: PollerRuntime): Promise<void> {
    let backoffMs = this.initialBackoffMs;

    while (!this.stopped && !runtime.abort.signal.aborted) {
      const tg = this.deps.getSettings();
      const token = this.deps.token.get();

      if (!tg?.enabled || !token) {
        if (this.poller === runtime) {
          this.poller = undefined;
          this.deps.settingsChanged();
        }

        return;
      }

      try {
        const updates = await this.client.getUpdates(
          token,
          {
            ...(runtime.offset !== undefined && {offset: runtime.offset}),
            timeout: this.pollTimeoutSec,
            allowed_updates: ['message', 'callback_query'],
          },
          runtime.abort.signal,
        );

        if (runtime.abort.signal.aborted) return;

        if (runtime.state !== 'connected' || runtime.lastError !== undefined) {
          runtime.state = 'connected';
          delete runtime.lastError;
          this.deps.settingsChanged();
        }

        backoffMs = this.initialBackoffMs;

        for (const update of updates) {
          if (runtime.abort.signal.aborted) return;
          runtime.offset = Math.max(runtime.offset ?? 0, update.update_id + 1);
          await this.handleUpdate(token, update);
        }
      } catch (err) {
        if (runtime.abort.signal.aborted || this.stopped) return;

        const message = sanitizeTelegramError(err, token);
        const status =
          err instanceof TelegramApiError ? err.statusCode : undefined;

        runtime.state = 'error';
        runtime.lastError =
          status === 401
            ? 'Invalid BotFather token (401 Unauthorized).'
            : status === 409
              ? 'Another process is polling this Telegram bot (409 Conflict).'
              : message;

        this.deps.settingsChanged();

        if (status === 401) return;

        await sleep(backoffMs, runtime.abort.signal);
        backoffMs = Math.min(backoffMs * 2, this.maxBackoffMs);
      }
    }
  }

  /** @internal Exposed for deterministic unit tests. */
  async handleUpdate(token: string, update: TelegramUpdate): Promise<void> {
    if (this.stopped || token !== this.deps.token.get()) return;

    if (update.callback_query) {
      await this.handleCallbackQuery(token, update.callback_query);

      return;
    }

    if (update.message) {
      await this.handleMessage(token, update.message);
    }
  }

  private async handleCallbackQuery(
    token: string,
    query: TelegramCallbackQuery,
  ): Promise<void> {
    const tg = this.deps.getSettings();
    if (!tg?.enabled) return;

    const session = this.session;

    const answer = async (text: string, showAlert = false) => {
      if (session !== this.session) return;

      try {
        await this.client.answerCallbackQuery(token, {
          callback_query_id: query.id,
          text,
          show_alert: showAlert,
        });
      } catch {
        // Ignore expired callback queries.
      }
    };

    if (tg.ownerUserId === undefined || query.from.id !== tg.ownerUserId) {
      await answer('Unauthorized.', true);

      return;
    }

    if (query.message && query.message.chat.type !== 'private') {
      await answer('Approvals are only supported in private chat.', true);

      return;
    }

    const parsed = query.data ? parseTelegramCallbackData(query.data) : null;

    if (!parsed) {
      await answer('Unknown action.');

      return;
    }

    const pending = this.pendingApprovals.get(parsed.token);

    if (!pending) {
      await answer('This approval request has expired.');

      return;
    }

    if (pending.resolved || pending.resolving) {
      await answer('Already resolved.');

      return;
    }

    const built = buildTelegramApprovalResponse({
      requestId: pending.requestId,
      action: pending.action,
      ...(pending.suggest && {suggest: pending.suggest}),
      code: parsed.code,
    });

    if (!built) {
      await answer('That option is no longer valid.');

      return;
    }

    if (!this.deps.respondApproval) {
      await answer('Approvals are unavailable right now.', true);

      return;
    }

    pending.resolving = true;

    try {
      await this.deps.respondApproval(pending.threadId, built.msg);
      pending.resolved = true;
      await answer(built.statusLabel);
      await this.markApprovalCardResolved(token, pending, built.statusLabel);
    } catch (err) {
      pending.resolving = false;
      await answer(
        `Could not apply decision: ${sanitizeTelegramError(err, token)}`.slice(
          0,
          180,
        ),
        true,
      );
    }
  }

  private async handleMessage(
    token: string,
    msg: TelegramMessage,
  ): Promise<void> {
    if (msg.chat.type !== 'private') return;
    const from = msg.from;
    if (!from || from.is_bot) return;

    const tg = this.deps.getSettings();
    if (!tg?.enabled) return;

    const incomingTopicId = normalizeIncomingTopicId(msg);

    // Process forum topic lifecycle service messages from the paired owner.
    if (tg.ownerUserId !== undefined && from.id === tg.ownerUserId) {
      if (incomingTopicId !== undefined) {
        if (msg.forum_topic_created?.name) {
          if (!this.findBotByTopicId(incomingTopicId)) {
            this.upsertUnmappedTopic(incomingTopicId, {
              title: msg.forum_topic_created.name,
            });
          }
        }

        if (msg.forum_topic_edited?.name) {
          if (!this.findBotByTopicId(incomingTopicId)) {
            this.upsertUnmappedTopic(incomingTopicId, {
              title: msg.forum_topic_edited.name,
            });
          }
        }

        if (msg.forum_topic_closed) {
          const mappedBot = this.findBotByTopicId(incomingTopicId);

          if (mappedBot) {
            this.unlinkBotTopic(mappedBot.id, true);
          }
        }

        const replyCreatedName =
          msg.reply_to_message?.forum_topic_created?.name;

        if (replyCreatedName && !this.findBotByTopicId(incomingTopicId)) {
          this.upsertUnmappedTopic(incomingTopicId, {
            title: replyCreatedName,
          });
        }
      }
    }

    const trimmed = msg.text?.trim();
    const caption = msg.caption?.trim();
    const audioMedia = msg.voice ?? msg.audio;
    const hasPhoto = Boolean(msg.photo && msg.photo.length > 0);
    const imageDocument = isInboundImageDocument(msg.document)
      ? msg.document
      : undefined;

    const hasImage = hasPhoto || Boolean(imageDocument);
    if (!trimmed && !audioMedia && !hasImage && !caption) return;

    // Pairing flow when no owner is set yet.
    if (tg.ownerUserId === undefined) {
      if (!trimmed) return;

      const startMatch = /^\/start(?:@\S+)?(?:\s+(\S+))?$/i.exec(trimmed);
      const candidate = startMatch ? startMatch[1] : trimmed;

      if (
        tg.pairingCode &&
        candidate &&
        codesMatch(tg.pairingCode, candidate)
      ) {
        const pairedName = displayName(from);
        const base = this.withoutOwner(tg);
        const session = this.session;
        this.deps.updateSettings(() => {
          const next: StoredTelegramSettings = {
            ...base,
            enabled: true,
            ownerUserId: from.id,
            ownerChatId: msg.chat.id,
            ...(from.username ? {pairedUsername: from.username} : {}),
            ...(pairedName ? {pairedName} : {}),
          };

          return next;
        });

        this.deps.settingsChanged();

        await this.sendText(
          token,
          msg.chat.id,
          'Paired! You can now chat with Loop here.',
          {
            replyToMessageId: msg.message_id,
            ...(incomingTopicId !== undefined && {
              messageThreadId: incomingTopicId,
            }),
          },
        );

        if (session === this.session) await this.syncBotTopics();

        return;
      }

      await this.sendText(
        token,
        msg.chat.id,
        'This Loop bot is not paired yet. Send `/start <pairing-code>` using the code shown in Loop Settings → Editor → Telegram.',
        {
          replyToMessageId: msg.message_id,
          ...(incomingTopicId !== undefined && {
            messageThreadId: incomingTopicId,
          }),
        },
      );

      return;
    }

    // Strict owner-only authorization: silently ignore all other Telegram users.
    if (from.id !== tg.ownerUserId) return;

    // Keep ownerChatId and paired profile up to date.
    if (
      tg.ownerChatId !== msg.chat.id ||
      (from.username && tg.pairedUsername !== from.username)
    ) {
      const pairedName = displayName(from);
      this.deps.updateSettings(current =>
        current
          ? {
              ...current,
              ownerChatId: msg.chat.id,
              ...(from.username ? {pairedUsername: from.username} : {}),
              ...(pairedName ? {pairedName} : {}),
            }
          : current,
      );

      this.deps.settingsChanged();
    }

    const replyOpts = {
      replyToMessageId: msg.message_id,
      ...(incomingTopicId !== undefined && {messageThreadId: incomingTopicId}),
    };

    if (trimmed && /^\/start(?:@\S+)?(?:\s+.*)?$/i.test(trimmed)) {
      const generalBot = tg.generalBotId
        ? this.deps.getBot(tg.generalBotId)
        : undefined;

      const greeting = generalBot
        ? `Connected to Loop. General messages go to ${generalBot.name}. Send any message to chat.`
        : 'Connected to Loop. Assign a General bot in Settings → Editor → Telegram to start chatting.';

      await this.sendText(token, msg.chat.id, greeting, replyOpts);

      return;
    }

    // Pin both the thread and topic routing mode before any media work.
    const resolved = this.resolveInboundTargetBot(tg, incomingTopicId);

    if (!resolved) {
      await this.sendText(
        token,
        msg.chat.id,
        'No bot is currently assigned to control General. Choose a bot in Loop Settings → Editor → Telegram.',
        replyOpts,
      );

      return;
    }

    let content = trimmed || caption;
    const attachments: Attachment[] = [];

    if (!trimmed && (audioMedia || hasImage)) {
      const session = this.session;
      const pollSignal = this.poller?.abort.signal;
      const signal = AbortSignal.any([
        this.mediaAbort.signal,
        ...(pollSignal ? [pollSignal] : []),
        AbortSignal.timeout(60_000),
      ]);

      this.startTyping(resolved.bot.id, incomingTopicId);

      try {
        if (audioMedia) {
          content = await this.transcribeVoice(token, msg, audioMedia, signal);
        } else {
          const attachment = await this.saveImage(
            token,
            resolved.bot.threadId,
            msg,
            imageDocument,
            signal,
          );

          attachments.push(attachment);
          content = caption || '[Image attached]';
        }

        signal.throwIfAborted();
      } catch (err) {
        if (session !== this.session) return;
        this.stopTyping(resolved.bot.id);
        if (pollSignal?.aborted) return;
        const prefix = audioMedia
          ? "Couldn't transcribe voice message"
          : "Couldn't process image";

        const reason = sanitizeTelegramError(err, token);

        if (caption) {
          const note = audioMedia
            ? 'Voice message could not be transcribed'
            : 'Image could not be processed';

          this.routeInboundContent(
            resolved,
            msg,
            incomingTopicId,
            `${caption}\n\n[${note}]`,
          );
        }

        await this.sendText(
          token,
          msg.chat.id,
          `${prefix}: ${reason}`,
          replyOpts,
        );

        return;
      }
    }

    if (content) {
      this.routeInboundContent(
        resolved,
        msg,
        incomingTopicId,
        content,
        attachments,
      );
    }
  }

  /** Resolves which bot owns an inbound Telegram message (mapped per-bot topic vs General/unmapped topic). */
  private resolveInboundTargetBot(
    tg: StoredTelegramSettings,
    incomingTopicId: number | undefined,
  ): InboundTarget | undefined {
    if (incomingTopicId !== undefined) {
      const mappedBot = this.findBotByTopicId(incomingTopicId);
      if (mappedBot) return {bot: mappedBot, mapped: true};
    }

    const generalBot = tg.generalBotId
      ? this.deps.getBot(tg.generalBotId)
      : undefined;

    return generalBot ? {bot: generalBot, mapped: false} : undefined;
  }

  private routeInboundContent(
    resolved: InboundTarget,
    msg: TelegramMessage,
    incomingTopicId: number | undefined,
    content: string,
    attachments: Attachment[] = [],
  ): void {
    // Route 1: Message in a persistent per-bot topic -> directly to that bot's conversation.
    if (resolved.mapped && incomingTopicId !== undefined) {
      const inboundText = `${TELEGRAM_INBOUND_PREFIX} ${content}`;
      this.enqueueInboundForBot(
        resolved.bot,
        {
          text: inboundText,
          replyToMessageId: msg.message_id,
          messageThreadId: incomingTopicId,
        },
        attachments,
      );

      this.lastInboundTopicByBot.set(resolved.bot.id, incomingTopicId);

      return;
    }

    // Route 2: General topic -> General bot directly.
    if (incomingTopicId === undefined) {
      const inboundText = `${TELEGRAM_INBOUND_PREFIX} ${content}`;
      this.enqueueInboundForBot(
        resolved.bot,
        {
          text: inboundText,
          replyToMessageId: msg.message_id,
        },
        attachments,
      );

      this.lastInboundTopicByBot.set(resolved.bot.id, 'general');

      return;
    }

    // Route 3: Unmapped / manually created topic -> General bot with topic-aware context framing.
    const prevTopic = this.getUnmappedTopic(incomingTopicId);
    const priorTurns = prevTopic?.recentTurns ?? [];
    const lastTopic = this.lastInboundTopicByBot.get(resolved.bot.id);
    const switchedTopic = lastTopic !== incomingTopicId;

    const updatedTopic = this.upsertUnmappedTopic(incomingTopicId, {
      turn: {role: 'user', text: content},
    });

    const prefix = formatTelegramInboundPrefix(
      incomingTopicId,
      updatedTopic.title,
    );

    let inboundText: string;

    if (switchedTopic && priorTurns.length > 0) {
      const historyLines = priorTurns
        .map(t => `- ${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text}`)
        .join('\n');

      inboundText = `${prefix}\nRecent messages in this topic:\n${historyLines}\n\n${content}`;
    } else {
      inboundText = `${prefix} ${content}`;
    }

    this.enqueueInboundForBot(
      resolved.bot,
      {
        text: inboundText,
        replyToMessageId: msg.message_id,
        messageThreadId: incomingTopicId,
        unmappedTopicId: incomingTopicId,
      },
      attachments,
    );

    this.lastInboundTopicByBot.set(resolved.bot.id, incomingTopicId);
  }

  private async downloadMedia(
    token: string,
    fileId: string,
    signal: AbortSignal,
  ) {
    const file = await this.client.getFile(token, fileId, signal);
    signal.throwIfAborted();

    if (
      file.file_size !== undefined &&
      file.file_size > TELEGRAM_MAX_FILE_SIZE_BYTES
    ) {
      throw new Error("File exceeds Telegram's 20 MB limit.");
    }

    if (!file.file_path) {
      throw new Error('Telegram did not return a downloadable file path.');
    }

    const bytes = await this.client.downloadFile(token, file.file_path, signal);
    signal.throwIfAborted();

    return {bytes, filePath: file.file_path};
  }

  private async saveImage(
    token: string,
    threadId: string,
    msg: TelegramMessage,
    imageDocument: TelegramDocument | undefined,
    signal: AbortSignal,
  ): Promise<Attachment> {
    if (!this.deps.saveAttachment) {
      throw new Error('image attachments are unavailable.');
    }

    let fileId: string;
    let declaredMimeType: string | undefined;
    let declaredFileName: string | undefined;
    let fallbackBase: string;

    if (msg.photo && msg.photo.length > 0) {
      const selected = selectTelegramPhoto(msg.photo);

      if ('oversized' in selected) {
        throw new Error("file exceeds Telegram's 20 MB limit.");
      }

      fileId = selected.photo.file_id;
      fallbackBase = 'telegram-photo';
    } else if (imageDocument) {
      if (
        imageDocument.file_size !== undefined &&
        imageDocument.file_size > TELEGRAM_MAX_FILE_SIZE_BYTES
      ) {
        throw new Error("file exceeds Telegram's 20 MB limit.");
      }

      fileId = imageDocument.file_id;
      declaredMimeType = imageDocument.mime_type;
      declaredFileName = imageDocument.file_name;
      fallbackBase = 'telegram-image';
    } else {
      throw new Error('Missing image file.');
    }

    const {bytes, filePath} = await this.downloadMedia(token, fileId, signal);
    const mediaType = inferInboundImageMimeType(
      bytes,
      filePath,
      declaredMimeType,
    );

    const name = deriveInboundImageFileName(
      mediaType,
      declaredFileName,
      filePath,
      fallbackBase,
    );

    return this.deps.saveAttachment(threadId, {
      name,
      mediaType,
      data: new Uint8Array(bytes),
    });
  }

  private async transcribeVoice(
    token: string,
    msg: TelegramMessage,
    media: TelegramVoice | TelegramAudio,
    signal: AbortSignal,
  ): Promise<string> {
    if (!this.deps.transcribe) throw new Error(NO_TRANSCRIPTION_PROVIDER_ERROR);

    if (
      media.file_size !== undefined &&
      media.file_size > TELEGRAM_MAX_FILE_SIZE_BYTES
    ) {
      throw new Error("file exceeds Telegram's 20 MB limit.");
    }

    const {bytes: audio} = await this.downloadMedia(
      token,
      media.file_id,
      signal,
    );

    const mimeType =
      media.mime_type ?? (msg.voice ? 'audio/ogg' : 'audio/mpeg');

    const fileName = 'file_name' in media ? media.file_name : undefined;
    const transcript = (
      await this.deps.transcribe({
        audio,
        mimeType,
        signal,
        ...(fileName && {fileName}),
      })
    ).trim();

    if (!transcript) throw new Error('no speech was detected.');

    const caption = msg.caption?.trim();

    return caption
      ? `[Voice message] ${transcript}\n\nCaption: ${caption}`
      : `[Voice message] ${transcript}`;
  }

  private enqueueInboundForBot(
    bot: StoredBot,
    entry: QueuedTelegramReply,
    attachments: Attachment[] = [],
  ): void {
    const queue = this.pruneQueuedReplies(bot.id) ?? [];

    while (queue.length >= MAX_QUEUED_REPLIES_PER_BOT) {
      queue.shift();
      this.prunedReplies.set(bot.id, (this.prunedReplies.get(bot.id) ?? 0) + 1);
    }

    const queuedEntry: QueuedTelegramReply = {
      ...entry,
      enqueuedAt: this.now(),
    };

    queue.push(queuedEntry);
    this.queuedReplies.set(bot.id, queue);

    const session = this.session;
    const wasRunning = this.deps.running(bot.threadId);

    try {
      this.deps.deliver(bot.threadId, {
        text: entry.text,
        attachments,
      });
    } catch (err) {
      const idx = queue.indexOf(queuedEntry);
      if (idx >= 0) queue.splice(idx, 1);
      if (queue.length === 0) this.queuedReplies.delete(bot.id);
      throw err;
    }

    // Give an immediate start a chance to consume the entry before announcing a wait.
    setImmediate(() => {
      if (session !== this.session || !queue.includes(queuedEntry)) return;
      if (!wasRunning && this.deps.running(bot.threadId)) return;

      const target = this.pairedTarget();
      if (!target) return;
      this.enqueueOutbound(bot.id, async () => {
        if (!this.queuedReplies.get(bot.id)?.includes(queuedEntry)) return;

        await this.sendText(target.token, target.chatId, 'Message queued.', {
          replyToMessageId: entry.replyToMessageId,
          messageThreadId: entry.messageThreadId,
        });
      });
    });
  }

  private enqueueOutbound(
    botId: string,
    task: () => Promise<void>,
  ): Promise<void> {
    const prev = this.outboundQueues.get(botId) ?? Promise.resolve();

    const session = this.session;
    const next = prev
      .then(() => (session === this.session ? task() : undefined))
      .catch(err => {
        console.error('[telegram] outbound task failed:', err);
      })
      .finally(() => {
        if (this.outboundQueues.get(botId) === next) {
          this.outboundQueues.delete(botId);
        }
      });

    this.outboundQueues.set(botId, next);

    return next;
  }
}
