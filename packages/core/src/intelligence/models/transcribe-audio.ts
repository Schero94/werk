import {createGoogleGenerativeAI} from '@ai-sdk/google';
import {createVertex} from '@ai-sdk/google-vertex';
import {APICallError, generateText} from 'ai';

import {withTimeout} from '../../shared/signal.ts';
import {googleVertex} from './adapters/google-vertex.ts';
import {guardedFetch} from './adapters/request-guard.ts';
import {DEFAULT_SMALL_MODELS} from './model-config.ts';

/** Strict verbatim prompt so Gemini returns only the spoken text without preamble or markdown. */
export const GEMINI_TRANSCRIPTION_PROMPT =
  'Transcribe the spoken audio verbatim. Return only the spoken text with no preamble, speaker labels, quotes, or extra formatting. If there is no intelligible speech, return an empty string.';

const FALLBACK_GEMINI_MODEL = 'gemini-2.5-flash';

export interface GeminiAudioTranscriptionOptions {
  adapter: 'google' | 'google-vertex';
  audio: Uint8Array;
  mimeType: string;
  apiKey?: string;
  baseURL?: string;
  project?: string;
  location?: string;
  modelId?: string;
  fetch?: typeof fetch;
  /** Optional OAuth token getter used instead of Google ADC (primarily for deterministic tests). */
  vertexAccessToken?: () => Promise<string>;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
}

function normalizeAudioMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0]?.trim().toLowerCase();

  return base || 'audio/ogg';
}

function scrubSecret(message: string, secret?: string): string {
  let out = message;
  if (secret) out = out.split(secret).join('[REDACTED]');

  return out
    .replace(/\b(sk|pk|rk|key|xai|gsk|AIza)[-_A-Za-z0-9]{8,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
}

function buildGeminiModel(
  opts: GeminiAudioTranscriptionOptions,
  modelId: string,
) {
  const fetchFn = opts.fetch ?? guardedFetch;

  if (opts.adapter === 'google') {
    return createGoogleGenerativeAI({
      apiKey: opts.apiKey,
      baseURL: opts.baseURL,
      fetch: fetchFn,
    })(modelId);
  }

  if (!opts.fetch && !opts.vertexAccessToken) {
    return googleVertex.create(modelId, {
      apiKey: opts.apiKey,
      baseURL: opts.baseURL,
      project: opts.project,
      location: opts.location,
      providerName: 'Google Vertex AI',
    });
  }

  return createVertex({
    ...(opts.apiKey
      ? {apiKey: opts.apiKey}
      : {
          project: opts.project,
          location: opts.location,
          ...(opts.vertexAccessToken && {
            googleAuthOptions: {
              authClient: {
                getAccessToken: async () => ({
                  token: await opts.vertexAccessToken!(),
                }),
              } as never,
            },
          }),
        }),
    baseURL: opts.baseURL,
    fetch: fetchFn,
  })(modelId);
}

/** Transcribes audio bytes using Gemini multimodal `inlineData` via Google AI or Google Vertex AI. */
export async function transcribeAudioWithGemini(
  opts: GeminiAudioTranscriptionOptions,
): Promise<string> {
  const signal = withTimeout(opts.abortSignal, opts.timeoutMs ?? 60_000);
  const mediaType = normalizeAudioMimeType(opts.mimeType);
  const primaryModel =
    opts.modelId ?? DEFAULT_SMALL_MODELS[opts.adapter] ?? FALLBACK_GEMINI_MODEL;

  const callModel = async (modelId: string): Promise<string> => {
    const model = buildGeminiModel(opts, modelId);
    const result = await generateText({
      model,
      messages: [
        {
          role: 'user',
          content: [
            {type: 'text', text: GEMINI_TRANSCRIPTION_PROMPT},
            {type: 'file', data: opts.audio, mediaType},
          ],
        },
      ],
      maxRetries: 0,
      abortSignal: signal,
    });

    return result.text.trim();
  };

  try {
    return await callModel(primaryModel);
  } catch (primaryErr) {
    let finalErr: unknown = primaryErr;

    if (
      primaryModel !== FALLBACK_GEMINI_MODEL &&
      APICallError.isInstance(primaryErr) &&
      primaryErr.statusCode === 404
    ) {
      try {
        return await callModel(FALLBACK_GEMINI_MODEL);
      } catch (fallbackErr) {
        finalErr = fallbackErr;
      }
    }

    if (signal.aborted && !opts.abortSignal?.aborted) {
      throw new Error('Voice transcription timed out.');
    }

    if (APICallError.isInstance(finalErr)) {
      const code = finalErr.statusCode ? ` (${finalErr.statusCode})` : '';
      const raw = scrubSecret(finalErr.message, opts.apiKey);
      throw new Error(`Gemini transcription failed${code}: ${raw}`);
    }

    if (
      finalErr instanceof Error &&
      /could not load the default credentials|application default credentials|GOOGLE_APPLICATION_CREDENTIALS/i.test(
        finalErr.message,
      )
    ) {
      throw new Error(
        'Could not load Google Application Default Credentials for Vertex AI transcription.',
      );
    }

    const raw =
      finalErr instanceof Error
        ? scrubSecret(finalErr.message, opts.apiKey)
        : scrubSecret(String(finalErr), opts.apiKey);

    throw new Error(`Gemini transcription failed: ${raw}`);
  }
}
