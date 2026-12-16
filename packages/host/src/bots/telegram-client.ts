/**
 * Minimal Telegram Bot API client over native `fetch` with zero external dependencies.
 * Every error message is scrubbed so a BotFather token can never leak into logs or IPC responses.
 */

import {
  chunkTelegramHtml,
  type TelegramInlineKeyboardButton,
} from './telegram-format';

export type {TelegramInlineKeyboardButton};

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
export const TELEGRAM_MAX_CAPTION_LENGTH = 1024;
export const TELEGRAM_MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const TELEGRAM_MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
export const TELEGRAM_MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const TELEGRAM_MAX_AUDIO_BYTES = 50 * 1024 * 1024;

interface TelegramMediaFile {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

export interface TelegramSendPhotoParams {
  chat_id: number;
  message_thread_id?: number;
  photo: TelegramMediaFile;
  caption?: string;
  parse_mode?: 'HTML';
  reply_parameters?: {
    message_id: number;
    allow_sending_without_reply?: boolean;
  };
}

export interface TelegramSendDocumentParams {
  chat_id: number;
  message_thread_id?: number;
  document: TelegramMediaFile;
  caption?: string;
  parse_mode?: 'HTML';
  reply_parameters?: {
    message_id: number;
    allow_sending_without_reply?: boolean;
  };
}

export interface TelegramSendVideoParams {
  chat_id: number;
  message_thread_id?: number;
  video: TelegramMediaFile;
  supports_streaming?: boolean;
  caption?: string;
  parse_mode?: 'HTML';
  reply_parameters?: {
    message_id: number;
    allow_sending_without_reply?: boolean;
  };
}

export interface TelegramSendAudioParams {
  chat_id: number;
  message_thread_id?: number;
  audio: TelegramMediaFile;
  caption?: string;
  parse_mode?: 'HTML';
  reply_parameters?: {
    message_id: number;
    allow_sending_without_reply?: boolean;
  };
}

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

/** Telegram Bot API getFile / download cap (20 MB). */
export const TELEGRAM_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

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

export interface TelegramVoice {
  file_id: string;
  file_unique_id: string;
  duration: number;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramAudio {
  file_id: string;
  file_unique_id: string;
  duration: number;
  mime_type?: string;
  file_size?: number;
  file_name?: string;
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramDocument {
  file_id: string;
  file_unique_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramFile {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
  file_path?: string;
}

export interface TelegramMessage {
  message_id: number;
  message_thread_id?: number;
  is_topic_message?: boolean;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  voice?: TelegramVoice;
  audio?: TelegramAudio;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
  caption?: string;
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
const TELEGRAM_DEFAULT_UPLOAD_TIMEOUT_MS = 60_000;
const TELEGRAM_DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000;
const TELEGRAM_POLL_TIMEOUT_BUFFER_MS = 15_000;

export interface TelegramClientOptions {
  fetch?: TelegramFetch;
  baseUrl?: string;
  requestTimeoutMs?: number;
  uploadTimeoutMs?: number;
  downloadTimeoutMs?: number;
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

function isPhotoDimensionOrSizeError(err: unknown): boolean {
  if (!(err instanceof TelegramApiError) || err.statusCode !== 400) {
    return false;
  }

  return /PHOTO_INVALID_DIMENSIONS|PHOTO_SAVE_FILE_INVALID|IMAGE_PROCESS_FAILED|photo.*too big|dimensions/i.test(
    err.message,
  );
}

function isEntityParseError(err: unknown): boolean {
  if (!(err instanceof TelegramApiError) || err.statusCode !== 400) {
    return false;
  }

  return /can't parse entities|parse/i.test(err.message);
}

/** Strips HTML tags and decodes basic entities for plain-text caption fallback. */
function stripHtmlToPlainCaption(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/** Truncates a caption to Telegram's 1024-character limit, preserving valid HTML tags when `parseMode` is `'HTML'`. */
export function truncateTelegramCaption(
  caption: string,
  parseMode?: 'HTML',
  maxLen = TELEGRAM_MAX_CAPTION_LENGTH,
): string {
  const trimmed = caption.trim();
  if (!trimmed || trimmed.length <= maxLen) return trimmed;

  if (parseMode === 'HTML') {
    const first = chunkTelegramHtml(trimmed, maxLen)[0];
    if (first && first.length <= maxLen) return first;
  }

  const cut = Math.max(1, maxLen - 1);

  return `${trimmed.slice(0, cut).trimEnd()}…`;
}

function buildMediaForm(
  fieldName: 'photo' | 'document' | 'video' | 'audio',
  file: TelegramMediaFile,
  params: {
    chat_id: number;
    message_thread_id?: number;
    supports_streaming?: boolean;
    caption?: string;
    parse_mode?: 'HTML';
    reply_parameters?: {
      message_id: number;
      allow_sending_without_reply?: boolean;
    };
  },
): FormData {
  const form = new FormData();
  form.append('chat_id', String(params.chat_id));

  if (params.message_thread_id !== undefined) {
    form.append('message_thread_id', String(params.message_thread_id));
  }

  if (params.supports_streaming !== undefined) {
    form.append('supports_streaming', String(params.supports_streaming));
  }

  if (params.caption !== undefined) {
    const caption = truncateTelegramCaption(params.caption, params.parse_mode);

    if (caption) {
      form.append('caption', caption);
      if (params.parse_mode) form.append('parse_mode', params.parse_mode);
    }
  }

  if (params.reply_parameters) {
    form.append('reply_parameters', JSON.stringify(params.reply_parameters));
  }

  const copy = new Uint8Array(file.bytes.byteLength);
  copy.set(file.bytes);
  const blob = new Blob([copy], {type: file.contentType});
  form.append(fieldName, blob, file.filename);

  return form;
}

export class TelegramClient {
  private readonly fetchFn: TelegramFetch;
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;
  private readonly uploadTimeoutMs: number;
  private readonly downloadTimeoutMs: number;

  constructor(options: TelegramClientOptions = {}) {
    this.fetchFn = options.fetch ?? fetch;
    this.baseUrl = (options.baseUrl ?? TELEGRAM_API_BASE).replace(/\/+$/, '');
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? TELEGRAM_DEFAULT_REQUEST_TIMEOUT_MS;

    this.uploadTimeoutMs =
      options.uploadTimeoutMs ?? TELEGRAM_DEFAULT_UPLOAD_TIMEOUT_MS;

    this.downloadTimeoutMs =
      options.downloadTimeoutMs ?? TELEGRAM_DEFAULT_DOWNLOAD_TIMEOUT_MS;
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

  private async requestMultipart<T>(
    token: string,
    method: string,
    form: FormData,
    signal?: AbortSignal,
    timeoutMs: number = this.uploadTimeoutMs,
  ): Promise<T> {
    const url = `${this.baseUrl}/bot${encodeURIComponent(token)}/${method}`;
    const timed = createTimedAbort(timeoutMs, signal);

    try {
      let res: Response;

      try {
        res = await this.fetchFn(url, {
          method: 'POST',
          body: form,
          signal: timed.signal,
        });
      } catch (err) {
        if (timed.isTimedOut()) {
          throw new TelegramApiError(
            `Telegram ${method} upload timed out after ${timeoutMs}ms`,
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

  /**
   * Uploads a photo via multipart `sendPhoto`. Automatically falls back to `sendDocument` if the image exceeds
   * Telegram's 10 MB photo limit or Telegram rejects its dimensions, and falls back to plain-text captions on 400
   * HTML parse errors.
   */
  async sendPhoto(
    token: string,
    params: TelegramSendPhotoParams,
    signal?: AbortSignal,
  ): Promise<TelegramMessage> {
    const size = params.photo.bytes.byteLength;

    if (size > TELEGRAM_MAX_DOCUMENT_BYTES) {
      throw new TelegramApiError(
        `Telegram upload exceeds the ${Math.round(TELEGRAM_MAX_DOCUMENT_BYTES / (1024 * 1024))} MB limit.`,
      );
    }

    if (size > TELEGRAM_MAX_PHOTO_BYTES) {
      return this.sendDocument(
        token,
        {
          chat_id: params.chat_id,
          ...(params.message_thread_id !== undefined && {
            message_thread_id: params.message_thread_id,
          }),
          document: params.photo,
          ...(params.caption !== undefined && {caption: params.caption}),
          ...(params.parse_mode && {parse_mode: params.parse_mode}),
          ...(params.reply_parameters && {
            reply_parameters: params.reply_parameters,
          }),
        },
        signal,
      );
    }

    const form = buildMediaForm('photo', params.photo, params);

    try {
      return await this.requestMultipart<TelegramMessage>(
        token,
        'sendPhoto',
        form,
        signal,
      );
    } catch (err) {
      if (isPhotoDimensionOrSizeError(err)) {
        return this.sendDocument(
          token,
          {
            chat_id: params.chat_id,
            ...(params.message_thread_id !== undefined && {
              message_thread_id: params.message_thread_id,
            }),
            document: params.photo,
            ...(params.caption !== undefined && {caption: params.caption}),
            ...(params.parse_mode && {parse_mode: params.parse_mode}),
            ...(params.reply_parameters && {
              reply_parameters: params.reply_parameters,
            }),
          },
          signal,
        );
      }

      if (
        params.parse_mode === 'HTML' &&
        params.caption &&
        isEntityParseError(err)
      ) {
        const plainForm = buildMediaForm('photo', params.photo, {
          chat_id: params.chat_id,
          ...(params.message_thread_id !== undefined && {
            message_thread_id: params.message_thread_id,
          }),
          caption: stripHtmlToPlainCaption(params.caption),
          ...(params.reply_parameters && {
            reply_parameters: params.reply_parameters,
          }),
        });

        return this.requestMultipart<TelegramMessage>(
          token,
          'sendPhoto',
          plainForm,
          signal,
        );
      }

      throw err;
    }
  }

  /**
   * Uploads a file via multipart `sendDocument` (up to Telegram's 50 MB limit), with automatic plain-text caption
   * fallback on 400 HTML parse errors.
   */
  async sendDocument(
    token: string,
    params: TelegramSendDocumentParams,
    signal?: AbortSignal,
  ): Promise<TelegramMessage> {
    if (params.document.bytes.byteLength > TELEGRAM_MAX_DOCUMENT_BYTES) {
      throw new TelegramApiError(
        `Telegram document exceeds the ${Math.round(TELEGRAM_MAX_DOCUMENT_BYTES / (1024 * 1024))} MB limit.`,
      );
    }

    const form = buildMediaForm('document', params.document, params);

    try {
      return await this.requestMultipart<TelegramMessage>(
        token,
        'sendDocument',
        form,
        signal,
      );
    } catch (err) {
      if (
        params.parse_mode === 'HTML' &&
        params.caption &&
        isEntityParseError(err)
      ) {
        const plainForm = buildMediaForm('document', params.document, {
          chat_id: params.chat_id,
          ...(params.message_thread_id !== undefined && {
            message_thread_id: params.message_thread_id,
          }),
          caption: stripHtmlToPlainCaption(params.caption),
          ...(params.reply_parameters && {
            reply_parameters: params.reply_parameters,
          }),
        });

        return this.requestMultipart<TelegramMessage>(
          token,
          'sendDocument',
          plainForm,
          signal,
        );
      }

      throw err;
    }
  }

  /**
   * Uploads a video via multipart `sendVideo` (up to Telegram's 50 MB limit), defaulting
   * `supports_streaming` to `true` and falling back to plain-text captions on 400 HTML parse errors.
   */
  async sendVideo(
    token: string,
    params: TelegramSendVideoParams,
    signal?: AbortSignal,
  ): Promise<TelegramMessage> {
    if (params.video.bytes.byteLength > TELEGRAM_MAX_VIDEO_BYTES) {
      throw new TelegramApiError(
        `Telegram video exceeds the ${Math.round(TELEGRAM_MAX_VIDEO_BYTES / (1024 * 1024))} MB limit.`,
      );
    }

    const supportsStreaming = params.supports_streaming ?? true;
    const form = buildMediaForm('video', params.video, {
      ...params,
      supports_streaming: supportsStreaming,
    });

    try {
      return await this.requestMultipart<TelegramMessage>(
        token,
        'sendVideo',
        form,
        signal,
      );
    } catch (err) {
      if (
        params.parse_mode === 'HTML' &&
        params.caption &&
        isEntityParseError(err)
      ) {
        const plainForm = buildMediaForm('video', params.video, {
          chat_id: params.chat_id,
          ...(params.message_thread_id !== undefined && {
            message_thread_id: params.message_thread_id,
          }),
          supports_streaming: supportsStreaming,
          caption: stripHtmlToPlainCaption(params.caption),
          ...(params.reply_parameters && {
            reply_parameters: params.reply_parameters,
          }),
        });

        return this.requestMultipart<TelegramMessage>(
          token,
          'sendVideo',
          plainForm,
          signal,
        );
      }

      throw err;
    }
  }

  /**
   * Uploads an audio file via multipart `sendAudio` (up to Telegram's 50 MB limit), with automatic
   * plain-text caption fallback on 400 HTML parse errors.
   */
  async sendAudio(
    token: string,
    params: TelegramSendAudioParams,
    signal?: AbortSignal,
  ): Promise<TelegramMessage> {
    if (params.audio.bytes.byteLength > TELEGRAM_MAX_AUDIO_BYTES) {
      throw new TelegramApiError(
        `Telegram audio exceeds the ${Math.round(TELEGRAM_MAX_AUDIO_BYTES / (1024 * 1024))} MB limit.`,
      );
    }

    const form = buildMediaForm('audio', params.audio, params);

    try {
      return await this.requestMultipart<TelegramMessage>(
        token,
        'sendAudio',
        form,
        signal,
      );
    } catch (err) {
      if (
        params.parse_mode === 'HTML' &&
        params.caption &&
        isEntityParseError(err)
      ) {
        const plainForm = buildMediaForm('audio', params.audio, {
          chat_id: params.chat_id,
          ...(params.message_thread_id !== undefined && {
            message_thread_id: params.message_thread_id,
          }),
          caption: stripHtmlToPlainCaption(params.caption),
          ...(params.reply_parameters && {
            reply_parameters: params.reply_parameters,
          }),
        });

        return this.requestMultipart<TelegramMessage>(
          token,
          'sendAudio',
          plainForm,
          signal,
        );
      }

      throw err;
    }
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

  getFile(
    token: string,
    fileId: string,
    signal?: AbortSignal,
  ): Promise<TelegramFile> {
    return this.request<TelegramFile>(
      token,
      'getFile',
      {file_id: fileId},
      signal,
    );
  }

  async downloadFile(
    token: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const cleanPath = filePath.replace(/^\/+/, '');
    const url = `${this.baseUrl}/file/bot${encodeURIComponent(token)}/${cleanPath}`;
    const timeoutMs = this.downloadTimeoutMs;
    const timed = createTimedAbort(timeoutMs, signal);

    try {
      let res: Response;

      try {
        res = await this.fetchFn(url, {
          method: 'GET',
          signal: timed.signal,
        });
      } catch (err) {
        if (timed.isTimedOut()) {
          throw new TelegramApiError(
            `Telegram file download timed out after ${timeoutMs}ms`,
          );
        }

        if (signal?.aborted) throw err;
        throw new TelegramApiError(
          `Telegram file download failed: ${sanitizeTelegramError(err, token)}`,
        );
      }

      if (!res.ok) {
        throw new TelegramApiError(
          `Telegram file download failed (${res.status})`,
          res.status,
        );
      }

      const contentLength = res.headers.get('content-length');

      if (contentLength !== null) {
        const parsedLength = Number(contentLength);

        if (
          Number.isFinite(parsedLength) &&
          parsedLength > TELEGRAM_MAX_FILE_SIZE_BYTES
        ) {
          await res.body?.cancel().catch(() => {});
          throw new TelegramApiError(
            'Telegram file exceeds the 20 MB size limit.',
          );
        }
      }

      if (res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;

        try {
          while (true) {
            const {done, value} = await reader.read();
            if (done) break;
            total += value.byteLength;

            if (total > TELEGRAM_MAX_FILE_SIZE_BYTES) {
              await reader.cancel().catch(() => {});
              throw new TelegramApiError(
                'Telegram file exceeds the 20 MB size limit.',
              );
            }

            chunks.push(value);
          }
        } catch (err) {
          if (err instanceof TelegramApiError) throw err;

          if (timed.isTimedOut()) {
            throw new TelegramApiError(
              `Telegram file download timed out after ${timeoutMs}ms`,
            );
          }

          if (signal?.aborted) throw err;
          throw new TelegramApiError(
            `Telegram file download failed: ${sanitizeTelegramError(err, token)}`,
          );
        }

        const out = new Uint8Array(total);
        let offset = 0;

        for (const chunk of chunks) {
          out.set(chunk, offset);
          offset += chunk.byteLength;
        }

        return out;
      }

      let buf: ArrayBuffer;

      try {
        buf = await res.arrayBuffer();
      } catch (err) {
        if (timed.isTimedOut()) {
          throw new TelegramApiError(
            `Telegram file download timed out after ${timeoutMs}ms`,
          );
        }

        if (signal?.aborted) throw err;
        throw new TelegramApiError(
          `Telegram file download failed: ${sanitizeTelegramError(err, token)}`,
        );
      }

      if (buf.byteLength > TELEGRAM_MAX_FILE_SIZE_BYTES) {
        throw new TelegramApiError(
          'Telegram file exceeds the 20 MB size limit.',
        );
      }

      return new Uint8Array(buf);
    } finally {
      timed.cleanup();
    }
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
