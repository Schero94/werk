import {posthog} from 'posthog-js';

import type {TelemetrySuperProperties, TelemetryUserTraits} from './events.ts';
import {scrubProperties} from './scrub.ts';
import type {TelemetryAdapter} from './types.ts';

export interface PostHogBrowserAdapterOptions {
  apiKey: string;
  host: string;
  /** Persistent anonymous host ID (e.g. `host_<uuid>`) so desktop installs stay one person across updates. */
  bootstrapDistinctId?: string;
  /** Start opted out until settings confirm opt-in. */
  optOutByDefault?: boolean;
}

/**
 * PostHog Browser adapter implementing the provider-agnostic TelemetryAdapter contract.
 * Disables DOM autocapture and session recording so UI text / repo names are never scraped.
 */
export function createPostHogBrowserAdapter(
  options: PostHogBrowserAdapterOptions,
): TelemetryAdapter {
  let initialized = false;
  let enabled = !options.optOutByDefault;
  let bootstrapDistinctId = options.bootstrapDistinctId;
  let pendingSuperProperties: TelemetrySuperProperties = {};

  const ensureInit = () => {
    if (initialized) return;
    initialized = true;

    posthog.init(options.apiKey, {
      api_host: options.host,
      defaults: '2025-05-24',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_exceptions: true,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      persistence: 'localStorage',
      opt_out_capturing_by_default: options.optOutByDefault ?? false,
      ...(bootstrapDistinctId && {
        bootstrap: {
          distinctID: bootstrapDistinctId,
          isIdentifiedID: false,
        },
      }),
      before_send: event => {
        if (!enabled || !event) return null;

        if (event.properties) {
          event.properties = scrubProperties(event.properties);
        }

        return event;
      },
    });

    if (Object.keys(pendingSuperProperties).length > 0) {
      posthog.register(pendingSuperProperties as Record<string, unknown>);
    }
  };

  if (enabled) {
    ensureInit();
  }

  return {
    name: 'posthog-browser',

    capture(event: string, properties: Record<string, unknown>): void {
      if (!enabled) return;
      ensureInit();
      posthog.capture(event, properties);
    },

    captureException(error: Error, properties: Record<string, unknown>): void {
      if (!enabled) return;
      ensureInit();
      posthog.captureException(error, properties);
    },

    identify(userId: string, traits?: TelemetryUserTraits): void {
      if (!enabled || !userId) return;
      ensureInit();
      posthog.identify(userId, {
        ...(traits?.email && {email: traits.email}),
        ...(traits?.name && {name: traits.name}),
        ...(traits?.provider && {auth_provider: traits.provider}),
      });
    },

    reset(): void {
      if (!initialized) return;
      posthog.reset();
    },

    setSuperProperties(properties: TelemetrySuperProperties): void {
      pendingSuperProperties = {...pendingSuperProperties, ...properties};
      if (!initialized) return;
      posthog.register(pendingSuperProperties as Record<string, unknown>);
    },

    setDefaultDistinctId(distinctId: string): void {
      if (!distinctId) return;
      bootstrapDistinctId = distinctId;
    },

    setEnabled(next: boolean): void {
      enabled = next;

      if (next) {
        ensureInit();
        posthog.opt_in_capturing();
      } else if (initialized) {
        posthog.opt_out_capturing();
      }
    },

    async flush(): Promise<void> {
      // posthog-js batches and flushes automatically via sendBeacon / fetch.
    },

    async shutdown(): Promise<void> {
      // Nothing to tear down in browser.
    },
  };
}
