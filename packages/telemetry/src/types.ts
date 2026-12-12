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

export interface TelemetryCaptureOptions {
  /** Explicit person/install identifier (primarily used on server/host processes). */
  distinctId?: string;
}

/**
 * Low-level provider adapter interface. Implement this to plug in PostHog,
 * Sentry, OpenTelemetry, Amplitude, or any other analytics/error backend.
 */
export interface TelemetryAdapter {
  readonly name: string;
  capture(
    event: string,
    properties: Record<string, unknown>,
    distinctId?: string,
  ): void;
  captureException(
    error: Error,
    properties: Record<string, unknown>,
    distinctId?: string,
  ): void;
  captureAiGeneration?(
    event: AiGenerationEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void;
  captureAiTrace?(
    event: AiTraceEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void;
  captureAiSpan?(
    event: AiSpanEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void;
  captureAiEmbedding?(
    event: AiEmbeddingEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void;
  identify(userId: string, traits?: TelemetryUserTraits): void;
  reset(): void;
  setSuperProperties(properties: TelemetrySuperProperties): void;
  setEnabled(enabled: boolean): void;
  setDefaultDistinctId?(distinctId: string): void;
  flush(): Promise<void>;
  shutdown(): Promise<void>;
}

/**
 * Provider-agnostic telemetry client used across core, host, desktop, and server.
 */
export interface TelemetryClient {
  track<E extends TelemetryEventName>(
    event: E,
    properties: TelemetryEventMap[E],
    options?: TelemetryCaptureOptions,
  ): void;
  captureError(
    error: unknown,
    context: TelemetryErrorContext,
    options?: TelemetryCaptureOptions,
  ): void;
  captureAiGeneration(
    event: AiGenerationEvent,
    options?: TelemetryCaptureOptions,
  ): void;
  captureAiTrace(event: AiTraceEvent, options?: TelemetryCaptureOptions): void;
  captureAiSpan(event: AiSpanEvent, options?: TelemetryCaptureOptions): void;
  captureAiEmbedding(
    event: AiEmbeddingEvent,
    options?: TelemetryCaptureOptions,
  ): void;
  identify(userId: string, traits?: TelemetryUserTraits): void;
  reset(): void;
  setSuperProperties(properties: TelemetrySuperProperties): void;
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  setAiObservabilityEnabled(enabled: boolean): void;
  isAiObservabilityEnabled(): boolean;
  setDefaultDistinctId(distinctId: string): void;
  flush(): Promise<void>;
  shutdown(): Promise<void>;
}

export class NoopTelemetryAdapter implements TelemetryAdapter {
  readonly name = 'noop';
  capture(): void {}
  captureException(): void {}
  captureAiGeneration(): void {}
  captureAiTrace(): void {}
  captureAiSpan(): void {}
  captureAiEmbedding(): void {}
  identify(): void {}
  reset(): void {}
  setSuperProperties(): void {}
  setEnabled(): void {}
  async flush(): Promise<void> {}
  async shutdown(): Promise<void> {}
}

/**
 * Fan-out adapter so multiple providers (e.g. PostHog + Sentry or OTel) can run
 * side-by-side without changing any instrumentation callsites.
 */
export class CompositeTelemetryAdapter implements TelemetryAdapter {
  readonly name: string;
  private readonly adapters: TelemetryAdapter[];

  constructor(adapters: TelemetryAdapter[]) {
    this.adapters = adapters;
    this.name = adapters.map(a => a.name).join('+') || 'composite';
  }

  capture(
    event: string,
    properties: Record<string, unknown>,
    distinctId?: string,
  ): void {
    for (const adapter of this.adapters) {
      try {
        adapter.capture(event, properties, distinctId);
      } catch {
        // Telemetry must never crash the app.
      }
    }
  }

  captureException(
    error: Error,
    properties: Record<string, unknown>,
    distinctId?: string,
  ): void {
    for (const adapter of this.adapters) {
      try {
        adapter.captureException(error, properties, distinctId);
      } catch {
        // Telemetry must never crash the app.
      }
    }
  }

  captureAiGeneration(
    event: AiGenerationEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void {
    for (const adapter of this.adapters) {
      try {
        adapter.captureAiGeneration?.(event, superProperties, distinctId);
      } catch {
        // Telemetry must never crash the app.
      }
    }
  }

  captureAiTrace(
    event: AiTraceEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void {
    for (const adapter of this.adapters) {
      try {
        adapter.captureAiTrace?.(event, superProperties, distinctId);
      } catch {
        // Telemetry must never crash the app.
      }
    }
  }

  captureAiSpan(
    event: AiSpanEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void {
    for (const adapter of this.adapters) {
      try {
        adapter.captureAiSpan?.(event, superProperties, distinctId);
      } catch {
        // Telemetry must never crash the app.
      }
    }
  }

  captureAiEmbedding(
    event: AiEmbeddingEvent,
    superProperties: Record<string, unknown>,
    distinctId?: string,
  ): void {
    for (const adapter of this.adapters) {
      try {
        adapter.captureAiEmbedding?.(event, superProperties, distinctId);
      } catch {
        // Telemetry must never crash the app.
      }
    }
  }

  identify(userId: string, traits?: TelemetryUserTraits): void {
    for (const adapter of this.adapters) {
      try {
        adapter.identify(userId, traits);
      } catch {
        // Ignore adapter errors.
      }
    }
  }

  reset(): void {
    for (const adapter of this.adapters) {
      try {
        adapter.reset();
      } catch {
        // Ignore adapter errors.
      }
    }
  }

  setSuperProperties(properties: TelemetrySuperProperties): void {
    for (const adapter of this.adapters) {
      try {
        adapter.setSuperProperties(properties);
      } catch {
        // Ignore adapter errors.
      }
    }
  }

  setEnabled(enabled: boolean): void {
    for (const adapter of this.adapters) {
      try {
        adapter.setEnabled(enabled);
      } catch {
        // Ignore adapter errors.
      }
    }
  }

  setDefaultDistinctId(distinctId: string): void {
    for (const adapter of this.adapters) {
      try {
        adapter.setDefaultDistinctId?.(distinctId);
      } catch {
        // Ignore adapter errors.
      }
    }
  }

  async flush(): Promise<void> {
    await Promise.allSettled(this.adapters.map(a => a.flush()));
  }

  async shutdown(): Promise<void> {
    await Promise.allSettled(this.adapters.map(a => a.shutdown()));
  }
}
