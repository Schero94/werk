import {createVertexAnthropic} from '@ai-sdk/google-vertex/anthropic';
import {
  BIFROST_PROVIDER_ID,
  type Catalog,
  configFromBifrostModel,
  configFromCatalog,
  effectiveContextWindow,
  findApiKey,
  type MemoryModel,
  meteringMiddleware,
  type ModelConfig,
  modelFromSpec,
  modelHarnessFor,
  type ModelInputs,
  modelInputs,
  type ModelKeys,
  resolveMemoryModel as resolveHarnessMemoryModel,
  resolveModel,
  snapshotCatalog,
  validEffort,
} from '@n8n-loop/core';
import {type LanguageModel, wrapLanguageModel} from 'ai';

export interface ParsedModelSpec {
  providerId: string;
  modelId: string;
}

export interface ResolvedCliModel {
  id: string;
  label: string;
  model: LanguageModel;
  contextWindow: number;
  maxOutput: number;
  providerOptions?: ReturnType<typeof resolveModel>['providerOptions'];
  modelHarness: ReturnType<typeof modelHarnessFor>;
  inputs: ModelInputs;
  config: ModelConfig;
}

export interface ResolveModelOptions {
  spec: string;
  effort?: string;
  baseUrl?: string;
  oneShot?: boolean;
  /** Caps the context window below the model's own, like a thread's context limit in the app. */
  contextLimit?: number;
  env?: NodeJS.ProcessEnv;
  catalog?: Catalog;
}

const PROVIDER_ALIASES: Record<string, string> = {
  vertex: 'google-vertex',
};

/** Parses `<provider>/<model>` (accepting `vertex/` as an alias for `google-vertex/`). */
export function parseModelSpec(spec: string): ParsedModelSpec {
  const cut = spec.search(/[:/]/);

  if (cut === -1) {
    throw new Error(
      `Invalid model spec "${spec}". Expected "<provider>/<model>", e.g. "vertex/claude-opus-5-5" or "anthropic/claude-opus-5-5".`,
    );
  }

  const rawProvider = spec.slice(0, cut).trim();
  const modelId = spec.slice(cut + 1).trim();

  if (!rawProvider || !modelId) {
    throw new Error(
      `Invalid model spec "${spec}". Expected "<provider>/<model>".`,
    );
  }

  return {
    providerId: PROVIDER_ALIASES[rawProvider] ?? rawProvider,
    modelId,
  };
}

function isVertexClaude(providerId: string, modelId: string): boolean {
  return providerId === 'google-vertex' && modelId.startsWith('claude-');
}

function vertexAnthropicModelId(modelId: string): string {
  return modelId.replace(/@default$/, '');
}

/** Looks up a model's catalog config, with the same default context cap the desktop app gives a new model. */
export function lookupModelConfig(
  catalog: Catalog,
  spec: string,
  effort?: string,
  env: NodeJS.ProcessEnv = process.env,
): ModelConfig {
  const {providerId, modelId} = parseModelSpec(spec);

  let config: ModelConfig | undefined;

  if (isVertexClaude(providerId, modelId)) {
    const bare = vertexAnthropicModelId(modelId);
    config =
      configFromCatalog(catalog, 'google-vertex', modelId) ??
      configFromCatalog(catalog, 'google-vertex', `${bare}@default`) ??
      configFromCatalog(catalog, 'anthropic', bare);

    if (config) {
      config = {
        ...config,
        id: `google-vertex/${bare}`,
        providerId: 'google-vertex',
        providerName: catalog['google-vertex']?.name ?? 'Vertex',
        modelId: bare,
        adapter: 'google-vertex',
      };
    }
  } else if (providerId === BIFROST_PROVIDER_ID) {
    config = configFromBifrostModel(modelId, catalog);
  } else {
    config = configFromCatalog(catalog, providerId, modelId);
  }

  if (!config) {
    config = modelFromSpec(catalog, `${providerId}/${modelId}`, {}, env);
  }

  return {
    ...config,
    effort:
      effort !== undefined
        ? validEffort(config.reasoning, effort)
        : config.effort,
  };
}

/** Resolves a CLI model spec into a callable LanguageModel, harness, providerOptions, and context window. */
export function resolveCliModel(opts: ResolveModelOptions): ResolvedCliModel {
  const catalog = opts.catalog ?? snapshotCatalog();
  const config = lookupModelConfig(
    catalog,
    opts.spec,
    opts.effort,
    opts.env ?? process.env,
  );

  return resolveCliConfig(config, {...opts, catalog});
}

/** Makes a model config callable, through `--base-url` when given (Vertex Claude goes through Vertex's Anthropic API). */
function resolveCliConfig(
  config: ModelConfig,
  opts: Omit<ResolveModelOptions, 'spec' | 'effort'> & {catalog: Catalog},
): ResolvedCliModel {
  const env = opts.env ?? process.env;
  const {catalog} = opts;
  const use = opts.oneShot ? {oneShot: true} : {};
  // The same window the app gives a thread: the model's, lowered by its cap and then the thread's limit.
  const contextWindow = effectiveContextWindow(config, opts.contextLimit);

  if (isVertexClaude(config.providerId, config.modelId)) {
    const apiModelId = vertexAnthropicModelId(config.modelId);
    const anthropicView: ModelConfig = {
      ...config,
      adapter: 'anthropic',
      providerId: 'anthropic',
      modelId: apiModelId,
    };

    const project = env.GOOGLE_VERTEX_PROJECT ?? env.GOOGLE_CLOUD_PROJECT;
    const location = env.GOOGLE_VERTEX_LOCATION ?? 'global';
    const apiKey = env.GOOGLE_VERTEX_API_KEY;

    if (!opts.baseUrl && !apiKey && !project) {
      throw new Error(
        'No Vertex endpoint or Google Cloud project configured. Set GOOGLE_VERTEX_PROJECT (or pass --base-url).',
      );
    }

    const vertexAnthropic = createVertexAnthropic(
      opts.baseUrl
        ? {
            baseURL: opts.baseUrl,
            generateAuthToken: async () => apiKey ?? 'proxy',
          }
        : {
            project,
            location,
            ...(apiKey ? {generateAuthToken: async () => apiKey} : {}),
          },
    );

    const model = wrapLanguageModel({
      model: vertexAnthropic(apiModelId),
      middleware: meteringMiddleware(anthropicView),
    });

    const modelHarness = modelHarnessFor({
      adapter: 'anthropic',
      providerId: 'anthropic',
      modelId: apiModelId,
    });

    const providerOptions = modelHarness.providerOptions(anthropicView, use);
    const inputs = modelInputs(catalog, {
      providerId: 'anthropic',
      modelId: apiModelId,
    });

    return {
      id: config.id,
      label: `${config.providerName}: ${config.name}`,
      model,
      contextWindow,
      maxOutput: config.maxOutput,
      ...(Object.keys(providerOptions).length > 0 ? {providerOptions} : {}),
      modelHarness,
      inputs,
      config,
    };
  }

  const existing = findApiKey(config, {}, env);
  const baseUrl =
    opts.baseUrl ??
    (config.providerId === BIFROST_PROVIDER_ID
      ? (env.BIFROST_BASE_URL ?? env.BIFROST_URL)
      : undefined);

  const keys: ModelKeys = {
    ...(baseUrl ? {baseURL: baseUrl} : {}),
    ...(opts.baseUrl && !existing ? {model: 'proxy'} : {}),
  };

  const resolved = resolveModel(config, keys, env, use);
  const inputs = modelInputs(catalog, config);

  return {
    id: config.id,
    label: resolved.label,
    model: resolved.model,
    contextWindow,
    maxOutput: config.maxOutput,
    ...(resolved.providerOptions
      ? {providerOptions: resolved.providerOptions}
      : {}),
    modelHarness: resolved.modelHarness,
    inputs,
    config,
  };
}

/**
 * The observational memory model, chosen the way the app chooses it (core's `resolveMemoryModel`): `--memory-model`
 * when given, like the app's observer model setting, else the main model's provider's small model, else the main model
 * at its lowest effort.
 */
export function resolveMemoryModel(opts: {
  mainSpec: string;
  memorySpec?: string;
  baseUrl?: string;
  env?: NodeJS.ProcessEnv;
  catalog?: Catalog;
}): MemoryModel | undefined {
  const env = opts.env ?? process.env;
  const catalog = opts.catalog ?? snapshotCatalog();
  const main = lookupModelConfig(catalog, opts.mainSpec, undefined, env);
  const observer =
    opts.memorySpec !== undefined
      ? lookupModelConfig(catalog, opts.memorySpec, undefined, env)
      : undefined;

  return resolveHarnessMemoryModel(
    {
      observerModel: observer,
      smallModel: undefined,
      models: [],
      connection: id =>
        id === observer?.id ? {config: observer, env} : undefined,
    },
    catalog,
    {config: main, env},
    {},
    (config, _keys, _env, use) =>
      resolveCliConfig(config, {
        catalog,
        env,
        ...(opts.baseUrl && {baseUrl: opts.baseUrl}),
        ...(use.oneShot && {oneShot: true}),
      }),
  );
}
