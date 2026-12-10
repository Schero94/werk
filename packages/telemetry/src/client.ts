import type {
  TelemetryErrorContext,
  TelemetryEventMap,
  TelemetryEventName,
  TelemetrySuperProperties,
  TelemetryUserTraits,
} from './events.ts';
import {scrubError, scrubProperties} from './scrub.ts';
import {
  NoopTelemetryAdapter,
  type TelemetryAdapter,
  type TelemetryCaptureOptions,
  type TelemetryClient,
} from './types.ts';

export interface TelemetryClientOptions {
  adapter: TelemetryAdapter;
  enabled?: boolean;
  superProperties?: TelemetrySuperProperties;
  defaultDistinctId?: string;
}

export function createTelemetryClient(
  options: TelemetryClientOptions,
): TelemetryClient {
  const {adapter} = options;
  let enabled = options.enabled ?? true;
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
  superProperties?: TelemetrySuperProperties;
}

/**
 * Per-tenant/per-account telemetry view over a shared process-wide client.
 * Isolates `setEnabled`, `setDefaultDistinctId`, `setSuperProperties`, `reset`,
 * and `shutdown` so one tenant opting out or shutting down never affects others.
 */
export function createScopedTelemetryClient(
  base: TelemetryClient,
  options: ScopedTelemetryClientOptions,
): TelemetryClient {
  let scopedEnabled = options.enabled ?? true;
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
