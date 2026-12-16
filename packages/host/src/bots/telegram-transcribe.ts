import {type AdapterId, transcribeAudioWithGemini} from '@n8n-loop/core';

const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const OPENAI_PRIMARY_MODEL = 'gpt-4o-mini-transcribe';
const OPENAI_FALLBACK_MODEL = 'whisper-1';

export const NO_TRANSCRIPTION_PROVIDER_ERROR =
  'Voice transcription requires a configured OpenAI or Google / Vertex AI provider in n8n Loop settings.';

export interface TelegramTranscribeInput {
  audio: Uint8Array;
  mimeType: string;
  fileName?: string;
  signal?: AbortSignal;
}

export type TelegramTranscriber = (
  input: TelegramTranscribeInput,
) => Promise<string>;

interface TranscriptionCredentialSource {
  readonly credentials: readonly {id: string; adapter: AdapterId}[];
  credentialAuth(id: string):
    | {
        adapter: AdapterId;
        providerId: string;
        apiKey?: string;
        baseURL?: string;
        project?: string;
        location?: string;
      }
    | undefined;
}

export interface CreateTelegramTranscriberOptions {
  settings: TranscriptionCredentialSource;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  /** Optional OAuth token getter used instead of Google ADC (for deterministic tests). */
  vertexAccessToken?: () => Promise<string>;
}

type ResolvedTranscriptionProvider =
  | {kind: 'openai'; apiKey: string; baseURL?: string}
  | {kind: 'google'; apiKey: string; baseURL?: string}
  | {
      kind: 'google-vertex';
      apiKey?: string;
      baseURL?: string;
      project?: string;
      location?: string;
    };

function normalizeAudioMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0]?.trim().toLowerCase();

  return base || 'audio/ogg';
}

function filenameForMimeType(mimeType: string): string {
  switch (mimeType) {
    case 'audio/ogg':
    case 'audio/opus':
      return 'voice.ogg';
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'audio.mp3';
    case 'audio/mp4':
    case 'audio/m4a':
    case 'audio/x-m4a':
      return 'audio.m4a';
    case 'audio/wav':
    case 'audio/x-wav':
      return 'audio.wav';
    case 'audio/webm':
      return 'audio.webm';
    case 'audio/flac':
      return 'audio.flac';
    default:
      return 'voice.ogg';
  }
}

function scrubProviderError(message: string, secret?: string): string {
  let out = message;
  if (secret) out = out.split(secret).join('[REDACTED]');

  return out
    .replace(/\b(sk|pk|rk|key|xai|gsk|AIza)[-_A-Za-z0-9]{8,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveTranscriptionProvider(
  settings: TranscriptionCredentialSource,
  env: NodeJS.ProcessEnv,
): ResolvedTranscriptionProvider | undefined {
  // 1. OpenAI (saved credential, then environment)
  for (const cred of settings.credentials) {
    if (cred.adapter !== 'openai') continue;
    const auth = settings.credentialAuth(cred.id);

    if (auth?.apiKey) {
      return {
        kind: 'openai',
        apiKey: auth.apiKey,
        ...(auth.baseURL && {baseURL: auth.baseURL}),
      };
    }
  }

  const envOpenAi = env.OPENAI_API_KEY?.trim();
  if (envOpenAi) return {kind: 'openai', apiKey: envOpenAi};

  // 2. Google AI (saved credential, then environment)
  for (const cred of settings.credentials) {
    if (cred.adapter !== 'google') continue;
    const auth = settings.credentialAuth(cred.id);

    if (auth?.apiKey) {
      return {
        kind: 'google',
        apiKey: auth.apiKey,
        ...(auth.baseURL && {baseURL: auth.baseURL}),
      };
    }
  }

  const envGoogle =
    env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    env.GEMINI_API_KEY?.trim() ||
    env.GOOGLE_API_KEY?.trim();

  if (envGoogle) return {kind: 'google', apiKey: envGoogle};

  // 3. Google Vertex AI (saved credential, then environment)
  for (const cred of settings.credentials) {
    if (cred.adapter !== 'google-vertex') continue;
    const auth = settings.credentialAuth(cred.id);

    if (auth && (auth.apiKey || (auth.project && auth.location))) {
      return {
        kind: 'google-vertex',
        ...(auth.apiKey && {apiKey: auth.apiKey}),
        ...(auth.baseURL && {baseURL: auth.baseURL}),
        ...(auth.project && {project: auth.project}),
        ...(auth.location && {location: auth.location}),
      };
    }
  }

  const envVertexKey = env.GOOGLE_VERTEX_API_KEY?.trim();
  if (envVertexKey) return {kind: 'google-vertex', apiKey: envVertexKey};

  const envVertexProject = env.GOOGLE_VERTEX_PROJECT?.trim();
  const envVertexLocation = env.GOOGLE_VERTEX_LOCATION?.trim();

  if (envVertexProject && envVertexLocation) {
    return {
      kind: 'google-vertex',
      project: envVertexProject,
      location: envVertexLocation,
    };
  }

  return undefined;
}

async function readOpenAIErrorDetail(
  res: Response,
  apiKey: string,
): Promise<string> {
  const raw = await res.text().catch(() => '');
  if (!raw) return `HTTP ${res.status}`;

  try {
    const parsed = JSON.parse(raw) as {error?: {message?: string} | string};
    const msg =
      typeof parsed.error === 'string' ? parsed.error : parsed.error?.message;

    if (msg) return scrubProviderError(msg, apiKey);
  } catch {
    // Non-JSON error body.
  }

  const clean = scrubProviderError(raw, apiKey);

  return clean.length > 200 ? `${clean.slice(0, 197)}…` : clean;
}

async function transcribeWithOpenAI(
  provider: Extract<ResolvedTranscriptionProvider, {kind: 'openai'}>,
  input: TelegramTranscribeInput,
  fetchFn: typeof fetch,
): Promise<string> {
  const baseURL = (provider.baseURL ?? OPENAI_DEFAULT_BASE_URL).replace(
    /\/+$/,
    '',
  );

  const url = `${baseURL}/audio/transcriptions`;
  const mimeType = normalizeAudioMimeType(input.mimeType);
  const fileName = input.fileName?.trim() || filenameForMimeType(mimeType);

  // Both models share one deadline, including response body reads.
  const timeout = AbortSignal.timeout(60_000);
  const signal = input.signal
    ? AbortSignal.any([input.signal, timeout])
    : timeout;

  const attempt = async (model: string): Promise<Response> => {
    signal.throwIfAborted();
    const form = new FormData();
    const copy = new Uint8Array(input.audio);
    form.append('file', new Blob([copy], {type: mimeType}), fileName);
    form.append('model', model);
    form.append('response_format', 'json');

    try {
      return await fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: form,
        signal,
      });
    } catch (err) {
      signal.throwIfAborted();
      const reason = scrubProviderError(
        err instanceof Error ? err.message : String(err),
        provider.apiKey,
      );

      throw new Error(`OpenAI transcription request failed: ${reason}`);
    }
  };

  let res = await attempt(OPENAI_PRIMARY_MODEL);

  if (!res.ok && (res.status === 400 || res.status === 404)) {
    res = await attempt(OPENAI_FALLBACK_MODEL);
  }

  if (!res.ok) {
    const detail = await readOpenAIErrorDetail(res, provider.apiKey);
    throw new Error(`OpenAI transcription failed (${res.status}): ${detail}`);
  }

  const contentType = res.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    const data = (await res.json()) as {text?: unknown};

    return typeof data.text === 'string' ? data.text.trim() : '';
  }

  const body = (await res.text()).trim();

  try {
    const parsed = JSON.parse(body) as {text?: unknown};
    if (typeof parsed.text === 'string') return parsed.text.trim();
  } catch {
    // Plain-text transcription response.
  }

  return body;
}

/**
 * Builds an auto-detected voice transcriber backed by Loop's configured OpenAI, Google AI,
 * or Google Vertex AI credentials.
 */
export function createTelegramTranscriber(
  options: CreateTelegramTranscriberOptions,
): TelegramTranscriber {
  const fetchFn = options.fetch ?? fetch;
  const env = options.env ?? process.env;

  return async input => {
    const provider = resolveTranscriptionProvider(options.settings, env);
    if (!provider) throw new Error(NO_TRANSCRIPTION_PROVIDER_ERROR);

    if (provider.kind === 'openai') {
      return transcribeWithOpenAI(provider, input, fetchFn);
    }

    return transcribeAudioWithGemini({
      adapter: provider.kind,
      audio: input.audio,
      mimeType: input.mimeType,
      ...(provider.apiKey && {apiKey: provider.apiKey}),
      ...(provider.baseURL && {baseURL: provider.baseURL}),
      ...(provider.kind === 'google-vertex' &&
        provider.project && {project: provider.project}),
      ...(provider.kind === 'google-vertex' &&
        provider.location && {location: provider.location}),
      fetch: fetchFn,
      ...(options.vertexAccessToken && {
        vertexAccessToken: options.vertexAccessToken,
      }),
      ...(input.signal && {abortSignal: input.signal}),
    });
  };
}
