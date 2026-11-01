import {adapters} from './adapters/registry.ts';
import {validEffort} from './catalog.ts';
import {modelHarnessFor} from './harness/registry.ts';
import {
  effectiveContextWindow,
  findApiKey,
  type ModelConfig,
  type ModelKeys,
  type ResolvedModel,
} from './model-config.ts';

/** Builds the callable model for a config. Throws a user-readable error when no key can be found. */
export function resolveModel(
  config: ModelConfig,
  keys: ModelKeys = {},
  env: NodeJS.ProcessEnv = process.env,
): ResolvedModel {
  const found = findApiKey(config, keys, env);

  if (!found) {
    const hint = config.envKey
      ? ` Add one in Settings or set ${config.envKey}.`
      : ' Add one in Settings.';

    throw new Error(`No API key for ${config.providerName}.${hint}`);
  }

  const adapter = adapters[config.adapter];
  const effort = validEffort(config.reasoning, config.effort);
  const model = adapter.create(config.modelId, {
    apiKey: found.key,
    baseURL: keys.baseURL || config.baseURL,
    providerName: config.providerName,
  });

  const modelHarness = modelHarnessFor(config);
  const options = modelHarness.providerOptions({...config, effort});

  return {
    model,
    label: `${config.providerName}: ${config.name}`,
    contextWindow: effectiveContextWindow(config),
    modelHarness,
    ...(Object.keys(options).length > 0 ? {providerOptions: options} : {}),
  };
}
