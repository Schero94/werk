import {PostHog} from 'posthog-node';

import type {
  AiEmbeddingEvent,
  AiGenerationEvent,
  AiSpanEvent,
  AiTraceEvent,
} from './ai.ts';
import type {TelemetrySuperProperties, TelemetryUserTraits} from './events.ts';
import type {TelemetryAdapter} from './types.ts';

export interface PostHogNodeAdapterOptions {
  apiKey: string;
  host: string;
  /**
   * Enable automatic Node uncaughtException / unhandledRejection capture.
   * Defaults to `false` so process-level errors pass through `scrubError()`
   * and are not double-captured by raw SDK hooks.
   */
  enableExceptionAutocapture?: boolean;
  flushAt?: number;
  flushInterval?: number;
}

/**
 * PostHog Node adapter implementing the provider-agnostic TelemetryAdapter contract.
 */
export function createPostHogNodeAdapter(
  options: PostHogNodeAdapterOptions,
): TelemetryAdapter {
  let enabled = true;
  let superProperties: TelemetrySuperProperties = {};

  const client = new PostHog(options.apiKey, {
    host: options.host,
    flushAt: options.flushAt ?? 20,
    flushInterval: options.flushInterval ?? 10_000,
    enableExceptionAutocapture: options.enableExceptionAutocapture ?? false,
    disableGeoip: false,
  });

  return {
    name: 'posthog-node',

    capture(
      event: string,
      properties: Record<string, unknown>,
      distinctId?: string,
    ): void {
      if (!enabled) return;
      client.capture({
        distinctId: distinctId || 'anonymous-host',
        event,
        properties: {
          ...superProperties,
          ...properties,
        },
      });
    },

    captureException(
      error: Error,
      properties: Record<string, unknown>,
      distinctId?: string,
    ): void {
      if (!enabled) return;
      client.captureException(error, distinctId || 'anonymous-host', {
        ...superProperties,
        ...properties,
      });
    },

    captureAiGeneration(
      event: AiGenerationEvent,
      extraSuperProperties: Record<string, unknown>,
      distinctId?: string,
    ): void {
      if (!enabled) return;
      const isAnthropic =
        event.provider === 'anthropic' ||
        event.model.toLowerCase().includes('claude');

      const props: Record<string, unknown> = {
        ...superProperties,
        ...extraSuperProperties,
        ...event.properties,
        $ai_trace_id: event.traceId,
        $ai_session_id: event.sessionId ?? null,
        $ai_model: event.model,
        $ai_provider: event.provider,
      };

      const optionalEntries: Array<[string, unknown]> = [
        ['$ai_span_id', event.spanId],
        ['$ai_span_name', event.spanName],
        ['$ai_parent_id', event.parentId],
        ['$ai_input', event.input],
        ['$ai_output_choices', event.output],
        ['$ai_input_tokens', event.inputTokens],
        ['$ai_output_tokens', event.outputTokens],
        ['$ai_cache_read_input_tokens', event.cacheReadTokens],
        ['$ai_cache_creation_input_tokens', event.cacheWriteTokens],
        ['$ai_cache_creation_1h_input_tokens', event.cacheWrite1hTokens],
        ['$ai_reasoning_tokens', event.reasoningTokens],
        ['$ai_latency', event.latencySeconds],
        ['$ai_time_to_first_token', event.timeToFirstTokenSeconds],
        ['$ai_stream', event.stream],
        ['$ai_stop_reason', event.stopReason],
        ['$ai_http_status', event.httpStatus],
        ['$ai_base_url', event.baseUrl],
        ['$ai_is_error', event.isError],
        ['$ai_error', event.error],
        ['$ai_input_cost_usd', event.inputCostUsd],
        ['$ai_output_cost_usd', event.outputCostUsd],
        ['$ai_total_cost_usd', event.totalCostUsd],
      ];

      for (const [key, value] of optionalEntries) {
        if (value !== undefined) props[key] = value;
      }

      if (
        event.cacheReadTokens !== undefined ||
        event.cacheWriteTokens !== undefined
      ) {
        props.$ai_cache_reporting_exclusive = isAnthropic;
      }

      client.captureAi({
        distinctId: distinctId || 'anonymous-host',
        event: '$ai_generation',
        properties: props,
      });
    },

    captureAiTrace(
      event: AiTraceEvent,
      extraSuperProperties: Record<string, unknown>,
      distinctId?: string,
    ): void {
      if (!enabled) return;
      client.captureAi({
        distinctId: distinctId || 'anonymous-host',
        event: '$ai_trace',
        properties: {
          ...superProperties,
          ...extraSuperProperties,
          ...event.properties,
          $ai_trace_id: event.traceId,
          $ai_session_id: event.sessionId ?? null,
          ...(event.spanName ? {$ai_span_name: event.spanName} : {}),
          ...(event.inputState !== undefined
            ? {$ai_input_state: event.inputState}
            : {}),
          ...(event.outputState !== undefined
            ? {$ai_output_state: event.outputState}
            : {}),
          ...(event.latencySeconds !== undefined
            ? {$ai_latency: event.latencySeconds}
            : {}),
          ...(event.isError !== undefined ? {$ai_is_error: event.isError} : {}),
          ...(event.error !== undefined ? {$ai_error: event.error} : {}),
        },
      });
    },

    captureAiSpan(
      event: AiSpanEvent,
      extraSuperProperties: Record<string, unknown>,
      distinctId?: string,
    ): void {
      if (!enabled) return;
      client.captureAi({
        distinctId: distinctId || 'anonymous-host',
        event: '$ai_span',
        properties: {
          ...superProperties,
          ...extraSuperProperties,
          ...event.properties,
          $ai_trace_id: event.traceId,
          $ai_session_id: event.sessionId ?? null,
          ...(event.spanId ? {$ai_span_id: event.spanId} : {}),
          ...(event.parentId ? {$ai_parent_id: event.parentId} : {}),
          $ai_span_name: event.spanName,
          ...(event.inputState !== undefined
            ? {$ai_input_state: event.inputState}
            : {}),
          ...(event.outputState !== undefined
            ? {$ai_output_state: event.outputState}
            : {}),
          ...(event.latencySeconds !== undefined
            ? {$ai_latency: event.latencySeconds}
            : {}),
          ...(event.isError !== undefined ? {$ai_is_error: event.isError} : {}),
          ...(event.error !== undefined ? {$ai_error: event.error} : {}),
        },
      });
    },

    captureAiEmbedding(
      event: AiEmbeddingEvent,
      extraSuperProperties: Record<string, unknown>,
      distinctId?: string,
    ): void {
      if (!enabled) return;
      client.captureAi({
        distinctId: distinctId || 'anonymous-host',
        event: '$ai_embedding',
        properties: {
          ...superProperties,
          ...extraSuperProperties,
          ...event.properties,
          $ai_trace_id: event.traceId,
          $ai_session_id: event.sessionId ?? null,
          ...(event.spanId ? {$ai_span_id: event.spanId} : {}),
          ...(event.spanName ? {$ai_span_name: event.spanName} : {}),
          ...(event.parentId ? {$ai_parent_id: event.parentId} : {}),
          $ai_model: event.model,
          $ai_provider: event.provider,
          ...(event.input !== undefined ? {$ai_input: event.input} : {}),
          ...(event.inputTokens !== undefined
            ? {$ai_input_tokens: event.inputTokens}
            : {}),
          ...(event.latencySeconds !== undefined
            ? {$ai_latency: event.latencySeconds}
            : {}),
          ...(event.httpStatus !== undefined
            ? {$ai_http_status: event.httpStatus}
            : {}),
          ...(event.baseUrl ? {$ai_base_url: event.baseUrl} : {}),
          ...(event.isError !== undefined ? {$ai_is_error: event.isError} : {}),
          ...(event.error !== undefined ? {$ai_error: event.error} : {}),
          ...(event.totalCostUsd !== undefined
            ? {$ai_total_cost_usd: event.totalCostUsd}
            : {}),
        },
      });
    },

    identify(userId: string, traits?: TelemetryUserTraits): void {
      if (!enabled || !userId) return;
      client.identify({
        distinctId: userId,
        properties: {
          ...(traits?.email && {email: traits.email}),
          ...(traits?.name && {name: traits.name}),
          ...(traits?.provider && {auth_provider: traits.provider}),
        },
      });
    },

    reset(): void {
      // Server-side PostHog client is stateless per call.
    },

    setSuperProperties(properties: TelemetrySuperProperties): void {
      superProperties = {...superProperties, ...properties};
    },

    setEnabled(next: boolean): void {
      enabled = next;

      if (!next) {
        void client.disable();
      } else {
        void client.enable();
      }
    },

    async flush(): Promise<void> {
      await client.flush();
    },

    async shutdown(): Promise<void> {
      await client.shutdown();
    },
  };
}
