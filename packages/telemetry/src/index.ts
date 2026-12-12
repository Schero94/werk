export type {
  AiEmbeddingEvent,
  AiGenerationEvent,
  AiMessage,
  AiMessageContentPart,
  AiMessageRole,
  AiSpanEvent,
  AiTraceEvent,
} from './ai.ts';
export {
  createScopedTelemetryClient,
  createTelemetryClient,
  noopTelemetry,
  type ScopedTelemetryClientOptions,
  type TelemetryClientOptions,
} from './client.ts';
export {
  DEFAULT_AI_OBSERVABILITY_ENABLED,
  DEFAULT_POSTHOG_HOST,
  DEFAULT_POSTHOG_KEY,
  resolveBrowserTelemetryConfig,
  resolveNodeTelemetryConfig,
  type ResolvedTelemetryConfig,
} from './config.ts';
export type {
  TelemetryEnvironment,
  TelemetryErrorContext,
  TelemetryEventMap,
  TelemetryEventName,
  TelemetryRuntime,
  TelemetrySuperProperties,
  TelemetryUserTraits,
} from './events.ts';
export {
  scrubAiEmbedding,
  scrubAiGeneration,
  scrubAiSpan,
  scrubAiTrace,
  scrubAiValue,
  scrubError,
  scrubProperties,
  scrubString,
} from './scrub.ts';
export {
  CompositeTelemetryAdapter,
  NoopTelemetryAdapter,
  type TelemetryAdapter,
  type TelemetryCaptureOptions,
  type TelemetryClient,
} from './types.ts';
