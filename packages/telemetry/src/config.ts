import type {TelemetryEnvironment} from './events.ts';

/**
 * Public write-only PostHog project ingestion key for n8n Loop (EU Cloud, project 393382).
 * Override via POSTHOG_API_KEY / VITE_POSTHOG_KEY if pointing at a different project.
 */
export const DEFAULT_POSTHOG_KEY =
  'phc_oxjmmCXSEfADNpCyuUsRYJg7XMH7qfetqsqf6F7dpb2q';

export const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';

/**
 * Code-level toggle for AI observability ($ai_generation / $ai_trace / $ai_span / $ai_embedding).
 * Set to false to disable AI observability by default while keeping product analytics and error tracking on.
 * Can also be overridden per environment with AI_OBSERVABILITY_ENABLED / AI_OBSERVABILITY_DISABLED.
 */
export const DEFAULT_AI_OBSERVABILITY_ENABLED = false;

export interface ResolvedTelemetryConfig {
  enabled: boolean;
  aiObservabilityEnabled: boolean;
  env: TelemetryEnvironment;
  posthogKey: string;
  posthogHost: string;
}

function isTruthy(value: string | undefined): boolean {
  if (!value) return false;
  const v = value.trim().toLowerCase();

  return v === '1' || v === 'true' || v === 'yes';
}

function parseOptionalBoolean(value: string | undefined): boolean | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();

  if (v === '1' || v === 'true' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'no') return false;

  return undefined;
}

export function resolveNodeTelemetryConfig(options: {
  isProduction: boolean;
  env?: Record<string, string | undefined>;
}): ResolvedTelemetryConfig {
  const globalProcess = (
    globalThis as {process?: {env?: Record<string, string | undefined>}}
  ).process;

  const envVars = options.env ?? globalProcess?.env ?? {};
  const isTest =
    envVars.NODE_ENV === 'test' ||
    isTruthy(envVars.VITEST) ||
    isTruthy(envVars.LOOP_TEST);

  const disabled = isTruthy(envVars.TELEMETRY_DISABLED);
  const enableInDev =
    isTruthy(envVars.POSTHOG_ENABLE_IN_DEV) ||
    isTruthy(envVars.VITE_POSTHOG_ENABLE_IN_DEV);

  const env: TelemetryEnvironment = isTest
    ? 'test'
    : options.isProduction
      ? 'production'
      : 'development';

  const posthogKey =
    envVars.POSTHOG_API_KEY || envVars.VITE_POSTHOG_KEY || DEFAULT_POSTHOG_KEY;

  const posthogHost =
    envVars.POSTHOG_HOST || envVars.VITE_POSTHOG_HOST || DEFAULT_POSTHOG_HOST;

  const enabled =
    !disabled &&
    !isTest &&
    Boolean(posthogKey) &&
    (options.isProduction || enableInDev);

  const aiObservabilityEnabled =
    !isTruthy(envVars.AI_OBSERVABILITY_DISABLED) &&
    (parseOptionalBoolean(envVars.AI_OBSERVABILITY_ENABLED) ??
      DEFAULT_AI_OBSERVABILITY_ENABLED);

  return {enabled, aiObservabilityEnabled, env, posthogKey, posthogHost};
}

export function resolveBrowserTelemetryConfig(options: {
  isProduction: boolean;
  env?: Record<string, string | undefined>;
}): ResolvedTelemetryConfig {
  const envVars = options.env ?? {};
  const disabled = isTruthy(envVars.VITE_TELEMETRY_DISABLED);
  const enableInDev = isTruthy(envVars.VITE_POSTHOG_ENABLE_IN_DEV);

  const env: TelemetryEnvironment = options.isProduction
    ? 'production'
    : 'development';

  const posthogKey = envVars.VITE_POSTHOG_KEY || DEFAULT_POSTHOG_KEY;
  const posthogHost = envVars.VITE_POSTHOG_HOST || DEFAULT_POSTHOG_HOST;

  const enabled =
    !disabled && Boolean(posthogKey) && (options.isProduction || enableInDev);

  const aiObservabilityEnabled =
    !isTruthy(envVars.VITE_AI_OBSERVABILITY_DISABLED) &&
    (parseOptionalBoolean(envVars.VITE_AI_OBSERVABILITY_ENABLED) ??
      DEFAULT_AI_OBSERVABILITY_ENABLED);

  return {enabled, aiObservabilityEnabled, env, posthogKey, posthogHost};
}
