import type {ModelSummary} from '@n8n-loop/protocol';
import type {ModelReasoning} from '@n8n-loop/protocol/host-api/types';

/** The level a model runs at: its own pick when the model offers it, else the model's setting. */
export function effectiveEffort(
  model: ModelSummary | undefined,
  effort: string | null,
): string | null {
  if (!model?.reasoning) return null;

  return effort && model.reasoning.levels.includes(effort)
    ? effort
    : model.effort;
}

/** 1_050_000 -> "1.05M", 200_000 -> "200K" */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;

  return `${Math.round(n / 1000)}K`;
}

/** The one smaller size offered: the usual window, for models that accept much more at a higher price. */
const CONTEXT_STEP = 200_000;

/**
 * Context-window sizes to offer for a model, smallest first: 200K when it's below the model's window, the full
 * window, and `current` if it's something else (e.g. set by the agent).
 */
export function contextLimitOptions(
  contextWindow: number,
  current?: number,
): number[] {
  const sizes = new Set([contextWindow]);
  if (CONTEXT_STEP < contextWindow) sizes.add(CONTEXT_STEP);
  if (current && current < contextWindow) sizes.add(current);

  return [...sizes].sort((a, b) => a - b);
}

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "low -> max", or "On/off" for a toggle; null when the model has no reasoning control. */
export function reasoningSummary(r: ModelReasoning | null): string | null {
  if (!r) return null;
  if (r.via === 'toggle') return 'Reasoning on/off';

  return `Reasoning ${r.levels[0]}–${r.levels[r.levels.length - 1]}`;
}

/** How many of three signal bars a level lights: the lowest level lights one, the highest three. A toggle's "off" lights none. */
export function effortBars(r: ModelReasoning, effort: string): 0 | 1 | 2 | 3 {
  if (r.via === 'toggle') return effort === 'on' ? 3 : 0;
  const i = Math.max(0, r.levels.indexOf(effort));
  const last = Math.max(1, r.levels.length - 1);

  return (1 + Math.round((i / last) * 2)) as 1 | 2 | 3;
}
