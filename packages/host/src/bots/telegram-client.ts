/**
 * Minimal Telegram Bot API client over native `fetch` with zero external dependencies.
 * Every error message is scrubbed so a BotFather token can never leak into logs or IPC responses.
 */

import type {TelegramInlineKeyboardButton} from './telegram-format';

export type {TelegramInlineKeyboardButton};

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;

export interface TelegramSendMessageParams {
  chat_id: number;
  message_thread_id?: number;
  text: string;
  parse_mode?: 'HTML';
  reply_parameters?: {
    message_id: number;
    allow_sending_without_reply?: boolean;
  };
  link_preview_options?: {
    is_disabled?: boolean;
  };
  reply_markup?: {
    inline_keyboard: TelegramInlineKeyboardButton[][];
  };
}

export type TelegramFetch = typeof fetch;

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  username?: string;
  first_name?: string;
  last_name?: string;
  title?: string;
}

export interface TelegramMessage {
  message_id: number;
  message_thread_id?: number;
  is_topic_message?: boolean;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  forum_topic_created?: {
    name: string;
    icon_color?: number;
    icon_custom_emoji_id?: string;
  };
  forum_topic_edited?: {
    name?: string;
    icon_custom_emoji_id?: string;
  };
  forum_topic_closed?: Record<string, never>;
  forum_topic_reopened?: Record<string, never>;
  reply_to_message?: {
    message_id: number;
    date?: number;
    chat?: TelegramChat;
    forum_topic_created?: {
      name: string;
      icon_color?: number;
      icon_custom_emoji_id?: string;
    };
  };
}

export interface TelegramForumTopic {
  message_thread_id: number;
  name: string;
  icon_color: number;
  icon_custom_emoji_id?: string;
}

export interface TelegramCreateForumTopicParams {
  chat_id: number;
  name: string;
  icon_color?: number;
  icon_custom_emoji_id?: string;
}

export interface TelegramEditForumTopicParams {
  chat_id: number;
  message_thread_id: number;
  name?: string;
  icon_custom_emoji_id?: string;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramEditMessageTextParams {
  chat_id: number;
  message_id: number;
  text: string;
  parse_mode?: 'HTML';
  link_preview_options?: {
    is_disabled?: boolean;
  };
  reply_markup?: {
    inline_keyboard: TelegramInlineKeyboardButton[][];
  };
}

export interface TelegramEditMessageReplyMarkupParams {
  chat_id: number;
  message_id: number;
  reply_markup: {
    inline_keyboard: TelegramInlineKeyboardButton[][];
  };
}

export interface TelegramAnswerCallbackQueryParams {
  callback_query_id: string;
  text?: string;
  show_alert?: boolean;
}

interface TelegramApiSuccess<T> {
  ok: true;
  result: T;
}

interface TelegramApiFailure {
  ok: false;
  error_code?: number;
  description?: string;
  parameters?: {retry_after?: number};
}

type TelegramApiResponse<T> = TelegramApiSuccess<T> | TelegramApiFailure;

export class TelegramApiError extends Error {
  readonly statusCode?: number;

  constructor(
    message: string,
    statusCode?: number,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'TelegramApiError';
    this.statusCode = statusCode;
  }
}

/** Removes any occurrence of the bot token (or Telegram token URL segment) from an error string. */
export function sanitizeTelegramError(error: unknown, token?: string): string {
  let msg: string;
  if (error instanceof Error) msg = error.message;
  else if (typeof error === 'string') msg = error;
  else msg = String(error);

  if (token) {
    msg = msg.split(token).join('[REDACTED]');
    const encoded = encodeURIComponent(token);
    if (encoded !== token) msg = msg.split(encoded).join('[REDACTED]');
  }

  msg = msg.replace(/bot\d+(?::|%3A)[A-Za-z0-9_-]+/gi, 'bot[REDACTED]');

  return msg;
}

const TELEGRAM_DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const TELEGRAM_POLL_TIMEOUT_BUFFER_MS = 15_000;

export interface TelegramClientOptions {
  fetch?: TelegramFetch;
  baseUrl?: string;
  requestTimeoutMs?: number;
}

interface TimedAbort {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  cleanup: () => void;
}

function createTimedAbort(
  timeoutMs: number,
  callerSignal?: AbortSignal,
): TimedAbort {
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, {once: true});
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;

  if (
    timeoutMs > 0 &&
    Number.isFinite(timeoutMs) &&
    !controller.signal.aborted
  ) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(
        new DOMException(
          `Telegram request timed out after ${timeoutMs}ms`,
          'TimeoutError',
        ),
      );
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

export class TelegramClient {
  private readonly fetchFn: TelegramFetch;
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;

  constructor(options: TelegramClientOptions = {}) {
    this.fetchFn = options.fetch ?? fetch;
    this.baseUrl = (options.baseUrl ?? TELEGRAM_API_BASE).replace(/\/+$/, '');
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? TELEGRAM_DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private async parseResponse<T>(res: Response, token: string): Promise<T> {
    let data: TelegramApiResponse<T> | undefined;

    try {
      data = (await res.json()) as TelegramApiResponse<T>;
    } catch {
      if (!res.ok) {
        throw new TelegramApiError(
          `Telegram API error (${res.status})`,
          res.status,
        );
      }

      throw new TelegramApiError('Telegram API returned invalid JSON.');
    }

    if (!res.ok || !data.ok) {
      const code = !data.ok ? (data.error_code ?? res.status) : res.status;
      const desc =
        !data.ok && data.description
          ? sanitizeTelegramError(data.description, token)
          : `HTTP ${res.status}`;

      throw new TelegramApiError(
        `Telegram API error (${code}): ${desc}`,
        code,
        !data.ok ? data.parameters?.retry_after : undefined,
      );
    }

    return data.result;
  }

  private async request<T>(
    token: string,
    method: string,
    body?: Record<string, unknown>,
    signal?: AbortSignal,
    timeoutMs: number = this.requestTimeoutMs,
  ): Promise<T> {
    const url = `${this.baseUrl}/bot${encodeURIComponent(token)}/${method}`;
    const timed = createTimedAbort(timeoutMs, signal);

    try {
      let res: Response;

      try {
        res = await this.fetchFn(url, {
          method: body ? 'POST' : 'GET',
          ...(body && {
            headers: {'content-type': 'application/json'},
            body: JSON.stringify(body),
          }),
          signal: timed.signal,
        });
      } catch (err) {
        if (timed.isTimedOut()) {
          throw new TelegramApiError(
            `Telegram ${method} request timed out after ${timeoutMs}ms`,
          );
        }

        if (signal?.aborted) throw err;
        throw new TelegramApiError(
          `Telegram request failed: ${sanitizeTelegramError(err, token)}`,
        );
      }

      return await this.parseResponse<T>(res, token);
    } finally {
      timed.cleanup();
    }
  }

  getMe(token: string, signal?: AbortSignal): Promise<TelegramUser> {
    return this.request<TelegramUser>(token, 'getMe', undefined, signal);
  }

  getUpdates(
    token: string,
    params: {
      offset?: number;
      timeout: number;
      allowed_updates?: readonly string[];
    },
    signal?: AbortSignal,
  ): Promise<TelegramUpdate[]> {
    const pollTimeoutMs = Math.max(
      this.requestTimeoutMs,
      params.timeout * 1000 + TELEGRAM_POLL_TIMEOUT_BUFFER_MS,
    );

    return this.request<TelegramUpdate[]>(
      token,
      'getUpdates',
      {
        ...(params.offset !== undefined && {offset: params.offset}),
        timeout: params.timeout,
        allowed_updates: params.allowed_updates ?? [
          'message',
          'callback_query',
        ],
      },
      signal,
      pollTimeoutMs,
    );
  }

  sendMessage(
    token: string,
    params: TelegramSendMessageParams,
    signal?: AbortSignal,
  ): Promise<TelegramMessage> {
    return this.request<TelegramMessage>(
      token,
      'sendMessage',
      params as unknown as Record<string, unknown>,
      signal,
    );
  }

  sendChatAction(
    token: string,
    params: {chat_id: number; action: 'typing'; message_thread_id?: number},
    signal?: AbortSignal,
  ): Promise<boolean> {
    return this.request<boolean>(token, 'sendChatAction', params, signal);
  }

  createForumTopic(
    token: string,
    params: TelegramCreateForumTopicParams,
    signal?: AbortSignal,
  ): Promise<TelegramForumTopic> {
    return this.request<TelegramForumTopic>(
      token,
      'createForumTopic',
      params as unknown as Record<string, unknown>,
      signal,
    );
  }

  editForumTopic(
    token: string,
    params: TelegramEditForumTopicParams,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return this.request<boolean>(
      token,
      'editForumTopic',
      params as unknown as Record<string, unknown>,
      signal,
    );
  }

  answerCallbackQuery(
    token: string,
    params: TelegramAnswerCallbackQueryParams,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return this.request<boolean>(
      token,
      'answerCallbackQuery',
      params as unknown as Record<string, unknown>,
      signal,
    );
  }

  editMessageText(
    token: string,
    params: TelegramEditMessageTextParams,
    signal?: AbortSignal,
  ): Promise<TelegramMessage | boolean> {
    return this.request<TelegramMessage | boolean>(
      token,
      'editMessageText',
      params as unknown as Record<string, unknown>,
      signal,
    );
  }

  editMessageReplyMarkup(
    token: string,
    params: TelegramEditMessageReplyMarkupParams,
    signal?: AbortSignal,
  ): Promise<TelegramMessage | boolean> {
    return this.request<TelegramMessage | boolean>(
      token,
      'editMessageReplyMarkup',
      params as unknown as Record<string, unknown>,
      signal,
    );
  }
}

/**
 * Splits a message into chunks that each fit within Telegram's 4096-character limit, preferring paragraph breaks,
 * then line breaks, then spaces, and hard-splitting only when a single token exceeds `maxLen`.
 */
export function chunkTelegramMessage(
  text: string,
  maxLen = TELEGRAM_MAX_MESSAGE_LENGTH,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const chunks: string[] = [];
  let remaining = trimmed;

  while (remaining.length > maxLen) {
    const slice = remaining.slice(0, maxLen);
    let splitAt = -1;

    const minBreak = Math.floor(maxLen * 0.4);
    const para = slice.lastIndexOf('\n\n');
    if (para >= minBreak) splitAt = para;

    if (splitAt === -1) {
      const line = slice.lastIndexOf('\n');
      if (line >= minBreak) splitAt = line;
    }

    if (splitAt === -1) {
      const space = slice.lastIndexOf(' ');
      if (space >= minBreak) splitAt = space;
    }

    if (splitAt === -1) splitAt = maxLen;

    const piece = remaining.slice(0, splitAt).trimEnd();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitAt).trimStart();
  }

  if (remaining) chunks.push(remaining);

  return chunks;
}
