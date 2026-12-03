export type StepId =
  | 'welcome'
  | 'appearance'
  | 'connect'
  | 'model'
  | 'tools'
  | 'import'
  | 'showcase';

export const STEP_INFO: Record<StepId, {label: string}> = {
  welcome: {label: 'Welcome'},
  appearance: {label: 'Style'},
  connect: {label: 'Provider'},
  model: {label: 'Default model'},
  tools: {label: 'Apps'},
  import: {label: 'Import'},
  showcase: {label: 'Features'},
};

/**
 * The ordered steps for this session.
 * - `model` is included only for providers whose default model isn't auto-picked (OpenRouter, other catalog providers, Custom).
 * - `tools` is included when the curated MCP catalog has apps to connect.
 * - `import` is included on local hosts when other coding agents have new items to bring over.
 * - `showcase` is always the final step, introducing Loop's core features before entering the app.
 */
export function computeSteps({
  needsModel,
  showTools,
  canImport,
}: {
  needsModel: boolean;
  showTools: boolean;
  canImport: boolean;
}): StepId[] {
  return [
    'welcome',
    'appearance',
    'connect',
    ...(needsModel ? (['model'] as const) : []),
    ...(showTools ? (['tools'] as const) : []),
    ...(canImport ? (['import'] as const) : []),
    'showcase',
  ];
}

export function nextStep(
  steps: readonly StepId[],
  current: StepId,
): StepId | null {
  const i = steps.indexOf(current);
  if (i === -1 || i + 1 >= steps.length) return null;

  return steps[i + 1] ?? null;
}

export function prevStep(
  steps: readonly StepId[],
  current: StepId,
): StepId | null {
  const i = steps.indexOf(current);
  if (i <= 0) return null;

  return steps[i - 1] ?? null;
}
