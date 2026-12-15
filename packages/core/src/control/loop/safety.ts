import {APICallError, RetryError} from 'ai';

import {errorMessage} from '../../shared/errors.ts';
import {ModelCallError} from './errors.ts';

/** Provider finish reasons that indicate a safety or content-policy block. */
const SAFETY_FINISH_REASONS = new Set([
  'content-filter',
  'content_filter',
  'refusal',
  'safety',
  'prohibited_content',
  'blocklist',
  'spii',
  'recitation',
]);

export const BLOCKED_REPLY_MESSAGE =
  "The model provider's safety filter blocked this reply. Another model may take it on.";

export const HELD_BACK_MESSAGE =
  'The model declined part of this task for safety or policy reasons, so the answer may be incomplete. Another model may take it on.';

/** Whether a normalized or raw provider finish reason indicates a safety block. */
export function isSafetyFinishReason(
  finishReason?: string,
  rawFinishReason?: string,
): boolean {
  for (const r of [finishReason, rawFinishReason]) {
    if (r && SAFETY_FINISH_REASONS.has(r.trim().toLowerCase())) return true;
  }

  return false;
}

/** Provider error codes / types indicating a safety or cyber-policy block. */
const CYBER_POLICY_RE = /\bcyber_policy\b/i;
const CONTENT_POLICY_RE =
  /\bcontent_policy_violation\b|\bsafety_check\b|\bprohibited_content\b|usage policy|content management policy|blocked by safety|violates? (?:our )?(?:usage|content|safety) polic/i;

export interface SafetyPolicyMatch {
  code: string;
  message: string;
}

/**
 * Whether an API or stream error came from a provider's safety / cybersecurity safeguard
 * (OpenAI `cyber_policy`, OpenRouter/Gemini `content_policy_violation`, etc.).
 */
export function safetyPolicyError(err: unknown): SafetyPolicyMatch | undefined {
  let current: unknown = err;
  if (current instanceof ModelCallError) current = current.cause;
  if (RetryError.isInstance(current)) current = current.lastError;

  const parts: string[] = [];

  if (APICallError.isInstance(current)) {
    parts.push(current.message);
    if (current.responseBody) parts.push(current.responseBody);

    if (current.data !== undefined) {
      try {
        parts.push(JSON.stringify(current.data));
      } catch {
        // ignore unserializable data
      }
    }
  } else if (current && typeof current === 'object') {
    parts.push(errorMessage(current));
    const rec = current as {
      code?: unknown;
      type?: unknown;
      data?: unknown;
      cause?: unknown;
    };

    if (typeof rec.code === 'string') parts.push(rec.code);
    if (typeof rec.type === 'string') parts.push(rec.type);

    if (rec.data !== undefined) {
      try {
        parts.push(JSON.stringify(rec.data));
      } catch {
        // ignore
      }
    }

    if (rec.cause) parts.push(errorMessage(rec.cause));
  } else if (typeof current === 'string') {
    parts.push(current);
  }

  const combined = parts.join(' ');
  if (!combined) return undefined;

  if (CYBER_POLICY_RE.test(combined)) {
    return {
      code: 'cyber_policy',
      message:
        "The provider's cybersecurity safeguard blocked this request. Another model may take it on.",
    };
  }

  if (CONTENT_POLICY_RE.test(combined)) {
    const code = /content_policy_violation/i.test(combined)
      ? 'content_policy_violation'
      : 'content_policy';

    return {
      code,
      message:
        "The provider's safety filter blocked this request. Another model may take it on.",
    };
  }

  return undefined;
}

/**
 * Whether an assistant reply starts with the `Safety limit:` marker requested by the system prompt.
 * Only checks the first non-empty line so discussing the phrase later in a reply doesn't false-trigger.
 */
export function hasSafetyLimitMarker(text: string): boolean {
  const firstLine = text.split(/\r?\n/).find(line => line.trim().length > 0);

  if (!firstLine) return false;

  return /^\s*(?:\*{1,2})?safety limit:(?:\*{1,2})?(?:\s|$)/i.test(firstLine);
}

/** Strips provider routing prefixes and trailing snapshot/version suffixes for model-family comparison. */
function normalizeModelBase(id: string): string {
  const leaf = id.trim().toLowerCase().split('/').pop() ?? '';

  // Strip OpenRouter/provider variant suffixes (e.g. ":free", ":thinking") and date/version snapshots.
  return leaf
    .replace(/:[a-z0-9._-]+$/i, '')
    .replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8}|latest|\d{3})$/i, '')
    .replace(/@\d+$/i, '');
}

/**
 * Whether the provider silently served a different model family than requested
 * (e.g. OpenAI rerouting `gpt-6-astra` to `gpt-5.6-luna`), ignoring routing prefixes and date snapshots.
 */
export function detectModelReroute(
  requested: string | undefined,
  served: string | undefined,
): boolean {
  if (!requested || !served) return false;
  const req = normalizeModelBase(requested);
  const srv = normalizeModelBase(served);
  if (!req || !srv) return false;
  if (req === srv) return false;
  // Snapshot or variant of the same model (e.g. "claude-sonnet-4-5" vs "claude-sonnet-4-5-20250929").
  if (srv.startsWith(`${req}-`) || req.startsWith(`${srv}-`)) return false;

  return true;
}

export function reroutedMessage(requested: string, served: string): string {
  return `The provider served ${served} instead of ${requested}. A safety check may have rerouted this request.`;
}
