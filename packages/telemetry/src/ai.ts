/**
 * Provider-agnostic AI Observability event types.
 *
 * Adapters map these generic types to their backend schema (e.g. PostHog
 * `$ai_generation` / `$ai_trace` / `$ai_span` / `$ai_embedding`, OpenTelemetry
 * GenAI semantic conventions, Langfuse, etc.).
 */

export type AiMessageRole = 'system' | 'user' | 'assistant' | 'tool';

export type AiMessageContentPart =
  | {type: 'text'; text: string}
  | {type: 'reasoning'; text: string}
  | {
      type: 'function';
      function: {name: string; arguments: unknown};
    }
  | {type: 'image'; image: string}
  | {type: 'file'; mediaType?: string; name?: string};

export interface AiMessage {
  role: AiMessageRole;
  content: string | AiMessageContentPart[];
}

export interface AiGenerationEvent {
  /** Groups related AI events into a single trace (UUID or stable id). */
  traceId: string;
  /** Groups related traces into a multi-turn session (e.g. threadId); pass null for one-shot workloads. */
  sessionId?: string | null;
  spanId?: string;
  spanName?: string;
  parentId?: string;
  provider: string;
  model: string;
  input?: AiMessage[];
  output?: AiMessage[];
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cacheWrite1hTokens?: number;
  reasoningTokens?: number;
  /** Duration of the LLM call in seconds. */
  latencySeconds?: number;
  /** Time to first token in seconds (streaming calls). */
  timeToFirstTokenSeconds?: number;
  stream?: boolean;
  stopReason?: string;
  httpStatus?: number;
  baseUrl?: string;
  isError?: boolean;
  error?: string;
  inputCostUsd?: number;
  outputCostUsd?: number;
  totalCostUsd?: number;
  /** Extra metadata properties attached to the generation event. */
  properties?: Record<string, unknown>;
}

export interface AiTraceEvent {
  traceId: string;
  sessionId?: string | null;
  spanName?: string;
  inputState?: unknown;
  outputState?: unknown;
  latencySeconds?: number;
  isError?: boolean;
  error?: string;
  properties?: Record<string, unknown>;
}

export interface AiSpanEvent {
  traceId: string;
  sessionId?: string | null;
  spanId?: string;
  parentId?: string;
  spanName: string;
  inputState?: unknown;
  outputState?: unknown;
  latencySeconds?: number;
  isError?: boolean;
  error?: string;
  properties?: Record<string, unknown>;
}

export interface AiEmbeddingEvent {
  traceId: string;
  sessionId?: string | null;
  spanId?: string;
  spanName?: string;
  parentId?: string;
  provider: string;
  model: string;
  input?: string | string[];
  inputTokens?: number;
  latencySeconds?: number;
  httpStatus?: number;
  baseUrl?: string;
  isError?: boolean;
  error?: string;
  totalCostUsd?: number;
  properties?: Record<string, unknown>;
}
