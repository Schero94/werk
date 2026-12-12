import type {
  AiEmbeddingEvent,
  AiGenerationEvent,
  AiSpanEvent,
  AiTraceEvent,
} from './ai.ts';
import type {
  TelemetryErrorContext,
  TelemetryEventMap,
  TelemetryEventName,
  TelemetrySuperProperties,
  TelemetryUserTraits,
} from './events.ts';
import {
  scrubAiEmbedding,
  scrubAiGeneration,
  scrubAiSpan,
  scrubAiTrace,
  scrubError,
  scrubProperties,
} from './scrub.ts';
import {
  NoopTelemetryAdapter,
  type TelemetryAdapter,
  type TelemetryCaptureOptions,
  type TelemetryClient,
} from './types.ts';

export interface TelemetryClientOptions {
  adapter: TelemetryAdapter;
  enabled?: boolean;
  aiObservabilityEnabled?: boolean;
  superProperties?: TelemetrySuperProperties;
  defaultDistinctId?: string;
}

export function createTelemetryClient(
  options: TelemetryClientOptions,
): TelemetryClient {
  const {adapter} = options;
  let enabled = options.enabled ?? true;
  let aiObservabilityEnabled = options.aiObservabilityEnabled ?? true;
  let superProperties: TelemetrySuperProperties = {
    ...options.superProperties,
  };

  let defaultDistinctId = options.defaultDistinctId;

  try {
    adapter.setSuperProperties(superProperties);
    adapter.setEnabled(enabled);
  } catch {
    // Ignore init errors.
  }

  return {
    track<E extends TelemetryEventName>(
      event: E,
      properties: TelemetryEventMap[E],
      captureOptions?: TelemetryCaptureOptions,
    ): void {
      if (!enabled) return;

      try {
        const merged = scrubProperties({
          ...superProperties,
          ...(properties as Record<string, unknown>),
        });

        adapter.capture(
          event,
          merged,
          captureOptions?.distinctId ?? defaultDistinctId,
        );
      } catch {
        // Telemetry must never crash the app.
      }
    },

    captureError(
      error: unknown,
      context: TelemetryErrorContext,
      captureOptions?: TelemetryCaptureOptions,
    ): void {
      if (!enabled) return;

      try {
        const safeError = scrubError(error);
        const merged = scrubProperties({
          ...superProperties,
          ...(context as unknown as Record<string, unknown>),
        });

        adapter.captureException(
          safeError,
          merged,
          captureOptions?.distinctId ?? defaultDistinctId,
        );
      } catch {
        // Telemetry must never crash the app.
      }
    },

    captureAiGeneration(
      event: AiGenerationEvent,
      captureOptions?: TelemetryCaptureOptions,
    ): void {
      if (!enabled || !aiObservabilityEnabled) return;

      try {
        const safeEvent = scrubAiGeneration(event);
        const mergedSuper = scrubProperties({
          ...superProperties,
        } as Record<string, unknown>);

        adapter.captureAiGeneration?.(
          safeEvent,
          mergedSuper,
          captureOptions?.distinctId ?? defaultDistinctId,
        );
      } catch {
        // Telemetry must never crash the app.
      }
    },

    captureAiTrace(
      event: AiTraceEvent,
      captureOptions?: TelemetryCaptureOptions,
    ): void {
      if (!enabled || !aiObservabilityEnabled) return;

      try {
        const safeEvent = scrubAiTrace(event);
        const mergedSuper = scrubProperties({
          ...superProperties,
        } as Record<string, unknown>);

        adapter.captureAiTrace?.(
          safeEvent,
          mergedSuper,
          captureOptions?.distinctId ?? defaultDistinctId,
        );
      } catch {
        // Telemetry must never crash the app.
      }
    },

    captureAiSpan(
      event: AiSpanEvent,
      captureOptions?: TelemetryCaptureOptions,
    ): void {
      if (!enabled || !aiObservabilityEnabled) return;

      try {
        const safeEvent = scrubAiSpan(event);
        const mergedSuper = scrubProperties({
          ...superProperties,
        } as Record<string, unknown>);

        adapter.captureAiSpan?.(
          safeEvent,
          mergedSuper,
          captureOptions?.distinctId ?? defaultDistinctId,
        );
      } catch {
        // Telemetry must never crash the app.
      }
    },

    captureAiEmbedding(
      event: AiEmbeddingEvent,
      captureOptions?: TelemetryCaptureOptions,
    ): void {
      if (!enabled || !aiObservabilityEnabled) return;

      try {
        const safeEvent = scrubAiEmbedding(event);
        const mergedSuper = scrubProperties({
          ...superProperties,
        } as Record<string, unknown>);

        adapter.captureAiEmbedding?.(
          safeEvent,
          mergedSuper,
          captureOptions?.distinctId ?? defaultDistinctId,
        );
      } catch {
        // Telemetry must never crash the app.
      }
    },

    identify(userId: string, traits?: TelemetryUserTraits): void {
      if (!userId) return;
      defaultDistinctId = userId;
      if (!enabled) return;

      try {
        adapter.identify(userId, traits);
      } catch {
        // Ignore adapter errors.
      }
    },

    reset(): void {
      defaultDistinctId = undefined;

      try {
        adapter.reset();
      } catch {
        // Ignore adapter errors.
      }
    },

    setSuperProperties(properties: TelemetrySuperProperties): void {
      superProperties = {...superProperties, ...properties};

      try {
        adapter.setSuperProperties(superProperties);
      } catch {
        // Ignore adapter errors.
      }
    },

    setEnabled(next: boolean): void {
      enabled = next;

      try {
        adapter.setEnabled(next);
      } catch {
        // Ignore adapter errors.
      }
    },

    isEnabled(): boolean {
      return enabled;
    },

    setAiObservabilityEnabled(next: boolean): void {
      aiObservabilityEnabled = next;
    },

    isAiObservabilityEnabled(): boolean {
      return enabled && aiObservabilityEnabled;
    },

    setDefaultDistinctId(distinctId: string): void {
      defaultDistinctId = distinctId;

      try {
        adapter.setDefaultDistinctId?.(distinctId);
      } catch {
        // Ignore adapter errors.
      }
    },

    async flush(): Promise<void> {
      try {
        await adapter.flush();
      } catch {
        // Ignore adapter errors.
      }
    },

    async shutdown(): Promise<void> {
      try {
        await adapter.shutdown();
      } catch {
        // Ignore adapter errors.
      }
    },
  };
}

export interface ScopedTelemetryClientOptions {
  distinctId: string;
  enabled?: boolean;
  aiObservabilityEnabled?: boolean;
  superProperties?: TelemetrySuperProperties;
}

/**
 * Per-tenant/per-account telemetry view over a shared process-wide client.
 * Isolates `setEnabled`, `setAiObservabilityEnabled`, `setDefaultDistinctId`,
 * `setSuperProperties`, `reset`, and `shutdown` so one tenant opting out or
 * shutting down never affects others.
 */
export function createScopedTelemetryClient(
  base: TelemetryClient,
  options: ScopedTelemetryClientOptions,
): TelemetryClient {
  let scopedEnabled = options.enabled ?? true;
  let scopedAiEnabled = options.aiObservabilityEnabled ?? true;
  let scopedDistinctId = options.distinctId;
  let scopedSuperProperties: TelemetrySuperProperties = {
    ...options.superProperties,
  };

  return {
    track(event, properties, captureOptions) {
      if (!scopedEnabled || !base.isEnabled()) return;
      base.track(
        event,
        {...scopedSuperProperties, ...properties} as typeof properties,
        {
          distinctId: captureOptions?.distinctId ?? scopedDistinctId,
        },
      );
    },

    captureError(error, context, captureOptions) {
      if (!scopedEnabled || !base.isEnabled()) return;
      base.captureError(
        error,
        {...scopedSuperProperties, ...context},
        {
          distinctId: captureOptions?.distinctId ?? scopedDistinctId,
        },
      );
    },

    captureAiGeneration(event, captureOptions) {
      if (
        !scopedEnabled ||
        !scopedAiEnabled ||
        !base.isAiObservabilityEnabled()
      )
        return;
      base.captureAiGeneration(
        {
          ...event,
          properties: {...scopedSuperProperties, ...event.properties},
        },
        {distinctId: captureOptions?.distinctId ?? scopedDistinctId},
      );
    },

    captureAiTrace(event, captureOptions) {
      if (
        !scopedEnabled ||
        !scopedAiEnabled ||
        !base.isAiObservabilityEnabled()
      )
        return;
      base.captureAiTrace(
        {
          ...event,
          properties: {...scopedSuperProperties, ...event.properties},
        },
        {distinctId: captureOptions?.distinctId ?? scopedDistinctId},
      );
    },

    captureAiSpan(event, captureOptions) {
      if (
        !scopedEnabled ||
        !scopedAiEnabled ||
        !base.isAiObservabilityEnabled()
      )
        return;
      base.captureAiSpan(
        {
          ...event,
          properties: {...scopedSuperProperties, ...event.properties},
        },
        {distinctId: captureOptions?.distinctId ?? scopedDistinctId},
      );
    },

    captureAiEmbedding(event, captureOptions) {
      if (
        !scopedEnabled ||
        !scopedAiEnabled ||
        !base.isAiObservabilityEnabled()
      )
        return;
      base.captureAiEmbedding(
        {
          ...event,
          properties: {...scopedSuperProperties, ...event.properties},
        },
        {distinctId: captureOptions?.distinctId ?? scopedDistinctId},
      );
    },

    identify(userId, traits) {
      if (!userId) return;
      scopedDistinctId = userId;
      if (!scopedEnabled || !base.isEnabled()) return;
      base.identify(userId, traits);
    },

    reset() {
      scopedDistinctId = options.distinctId;
    },

    setSuperProperties(properties) {
      scopedSuperProperties = {...scopedSuperProperties, ...properties};
    },

    setEnabled(next) {
      scopedEnabled = next;
    },

    isEnabled() {
      return scopedEnabled && base.isEnabled();
    },

    setAiObservabilityEnabled(next) {
      scopedAiEnabled = next;
    },

    isAiObservabilityEnabled() {
      return (
        scopedEnabled && scopedAiEnabled && base.isAiObservabilityEnabled()
      );
    },

    setDefaultDistinctId(distinctId) {
      scopedDistinctId = distinctId;
    },

    async flush() {
      await base.flush();
    },

    async shutdown() {
      // Never shut down the shared process-wide base client from a tenant scope.
    },
  };
}

/** Shared no-op client used as default in tests and unconfigured runtimes. */
export const noopTelemetry: TelemetryClient = createTelemetryClient({
  adapter: new NoopTelemetryAdapter(),
  enabled: false,
});
