import type {StepUsage} from '@n8n-loop/protocol';
import type {ModelPricing} from '@n8n-loop/protocol/host-api/types';

function cacheParts(u: StepUsage) {
  return {
    cacheReadTokens: u.cacheReadTokens,
    cacheWriteTokens: u.cacheWriteTokens,
    uncached: Math.max(
      u.inputTokens - u.cacheReadTokens - u.cacheWriteTokens,
      0,
    ),
  };
}

export interface Cost {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  total: number;
  /** Cache prices weren't listed, so cached tokens are priced as regular input. */
  estimated: boolean;
}

/** A model call's cost in USD, from per-million-token prices. */
export function stepCost(u: StepUsage, p: ModelPricing): Cost {
  const {
    cacheReadTokens: read,
    cacheWriteTokens: write,
    uncached,
  } = cacheParts(u);

  const cost = {
    input: (uncached * p.input) / 1e6,
    cacheRead: (read * (p.cacheRead ?? p.input)) / 1e6,
    cacheWrite: (write * (p.cacheWrite ?? p.input)) / 1e6,
    output: (u.outputTokens * p.output) / 1e6,
  };

  return {
    ...cost,
    total: cost.input + cost.cacheRead + cost.cacheWrite + cost.output,
    estimated:
      (read > 0 && p.cacheRead === undefined) ||
      (write > 0 && p.cacheWrite === undefined),
  };
}

/** Dollars at a precision that still shows small amounts: $0.0001, $0.083, $2.28. */
export function usd(n: number): string {
  if (n === 0) return '$0';
  if (n < 0.0001) return '<$0.0001';
  if (n < 0.01) return `$${n.toFixed(4)}`;

  return `$${n.toFixed(n < 1 ? 3 : 2)}`;
}

/** What a run of model calls cost in USD. */
export function totalCost(
  steps: readonly StepUsage[],
  p: ModelPricing,
): number {
  return steps.reduce((sum, u) => sum + stepCost(u, p).total, 0);
}

/** Dollars rounded to cents, for compact labels: $0.08, $2.28, $1,367.91. Amounts under a cent read "<$0.01". */
export function usdCents(n: number): string {
  if (n > 0 && n < 0.005) return '<$0.01';

  return `$${n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}
