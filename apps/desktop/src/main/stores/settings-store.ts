import {randomUUID} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

import {
  baseURLProblem,
  type Catalog,
  configFromCatalog,
  configFromCustom,
  DEFAULT_MODELS,
  findApiKey,
  listProviders,
  type ModelConfig,
  type ModelKeys,
  modelFromSpec,
  snapshotCatalog,
  validEffort,
} from '@rokura/core';
import type {HostEnv} from '@rokura/host';
import type {AuthStore, SecretStore} from '@rokura/mcp';
import {
  type AdapterId,
  type ApprovalPolicy,
  type NetworkAccess,
  PermissionRule,
  sameRule,
} from '@rokura/protocol';
import type {
  AddModelInput,
  CredentialInput,
  CredentialUpdate,
  ModelUpdate,
  SettingsUpdate,
} from '@rokura/protocol/host-api/inputs';
import type {
  AppSettings,
  CredentialSummary,
  ModelSummary,
  ProviderSummary,
} from '@rokura/protocol/host-api/types';

import {fileVersion} from './file-version';

/** Providers that always show up in Settings so their key can be added before any model is. */
export const PRESET_PROVIDERS = ['anthropic', 'openai'] as const;

/** A saved key and endpoint. The key is encrypted with the host's cipher (the OS keychain on desktop). */
interface StoredCredential {
  id: string;
  name: string;
  providerId: string;
  adapter: AdapterId;
  baseURL?: string;
  apiKey?: string;
  /** The last connection check of this key and endpoint; dropped when either changes. */
  check?: {ok: boolean; message?: string};
}

interface StoredSettings {
  /** 1 (absent): one key per provider and a free-text model. 2: model list with provider keys. 3: credentials. */
  version: number;
  /** The single folder older versions opened; migrated into a project on first launch. */
  workspace?: string | null;
  policy: ApprovalPolicy;
  /** Saved "always allow" and "always deny" answers to approvals, for every project. */
  rules?: PermissionRule[];
  network?: NetworkAccess;
  credentials: StoredCredential[];
  models: ModelConfig[];
  defaultModelId: string | null;
  /** Absent or null: chosen automatically. */
  smallModelId?: string | null;
  subagentModelId?: string | null;
  observerModelId?: string | null;
  /** Push thread snapshots to origin; off when absent. */
  pushSnapshots?: boolean;
  /** Memory changes wait for the user's approval; saved at once when absent. */
  memoryAskFirst?: boolean;
  /** Memory watch: `on` when absent, `shadow` to decide and log without writing, `off` to stop every background source. */
  memoryWatch?: 'on' | 'shadow' | 'off';
  /** MB of per-turn changes kept per thread; 50 when absent. */
  turnHistoryMB?: number;
  /** Daytona's API key and the git token its sandboxes use, encrypted like API keys. */
  daytona?: {apiKey?: string; apiUrl?: string; gitToken?: string};
  /** Values for `${NAME}` in MCP server configs, encrypted like API keys. */
  mcpSecrets?: Record<string, string>;
  /** OAuth registrations and tokens for MCP servers, by server URL, encrypted like API keys. */
  mcpAuth?: Record<string, string>;
  /** Older fields, dropped once migrated. */
  model?: string;
  keys?: {anthropic?: string; openai?: string};
  providerKeys?: Record<string, string>;
}

const VERSION = 3;
const DEFAULTS: StoredSettings = {
  version: VERSION,
  policy: 'ask',
  credentials: [],
  models: [],
  defaultModelId: null,
};

export class SettingsStore {
  private readonly file: string;
  private readonly cipher: HostEnv['cipher'];
  private data: StoredSettings;
  /** The version of the file this copy last read or wrote. */
  private version = 0;

  constructor(env: Pick<HostEnv, 'dataDir' | 'cipher'>) {
    this.file = join(env.dataDir, 'settings.json');
    this.cipher = env.cipher;
    this.data = {...DEFAULTS, credentials: [], models: []};
    if (existsSync(this.file)) this.load();
  }

  /** Picks up what another running copy of the app saved. Returns whether anything changed. */
  refresh(): boolean {
    if (fileVersion(this.file) === this.version) return false;

    return this.load();
  }

  private load(): boolean {
    this.version = fileVersion(this.file);

    try {
      this.data = {
        ...DEFAULTS,
        credentials: [],
        models: [],
        version: 1,
        ...JSON.parse(readFileSync(this.file, 'utf8')),
      };
    } catch {
      return false;
    }

    if (this.data.version < VERSION) this.migrate();

    return true;
  }

  get policy(): ApprovalPolicy {
    return this.data.policy;
  }

  /** The saved rules that still parse; a hand-edited file can't smuggle in a malformed one. */
  get rules(): PermissionRule[] {
    this.refresh();

    return (this.data.rules ?? []).flatMap(r => {
      const parsed = PermissionRule.safeParse(r);

      return parsed.success ? [parsed.data] : [];
    });
  }

  /** Saves rules, skipping ones already saved. A new rule replaces one with the same match and the other decision. */
  addRules(rules: readonly PermissionRule[]): void {
    this.refresh();
    let saved = this.rules;

    for (const rule of rules) {
      const valid = PermissionRule.parse(rule);

      saved = saved.filter(
        r => JSON.stringify(r.match) !== JSON.stringify(valid.match),
      );

      saved.push(valid);
    }

    this.data.rules = saved;
    this.save();
  }

  removeRule(rule: PermissionRule): void {
    this.refresh();
    this.data.rules = this.rules.filter(r => !sameRule(r, rule));
    this.save();
  }

  get network(): NetworkAccess {
    return this.data.network ?? 'off';
  }

  get defaultModelId(): string | null {
    return this.data.defaultModelId;
  }

  /** The model the user picked for quick background jobs, if it's still enabled. */
  get smallModel(): ModelConfig | undefined {
    return this.model(this.data.smallModelId);
  }

  /** The model the user picked for subagents, if it's still enabled. */
  get subagentModel(): ModelConfig | undefined {
    return this.model(this.data.subagentModelId);
  }

  get pushSnapshots(): boolean {
    return this.data.pushSnapshots ?? false;
  }

  get memoryAskFirst(): boolean {
    return this.data.memoryAskFirst ?? false;
  }

  get memoryWatch(): 'on' | 'shadow' | 'off' {
    return this.data.memoryWatch ?? 'on';
  }

  get turnHistoryBytes(): number {
    return (this.data.turnHistoryMB ?? 50) * 1024 * 1024;
  }

  /** Every secret value saved here, decrypted, so other stores can refuse to save a copy of one in plain text. */
  *secretValues(): Generator<string> {
    this.refresh();
    const d = this.data.daytona;
    const encrypted = [
      ...this.data.credentials.map(c => c.apiKey),
      d?.apiKey,
      d?.gitToken,
      ...Object.values(this.data.mcpSecrets ?? {}),
    ];

    for (const value of encrypted) {
      const plain = this.decrypt(value);
      if (plain) yield plain;
    }
  }

  /** Daytona's connection, decrypted, or undefined when no API key is saved. */
  get daytona():
    | {apiKey: string; apiUrl?: string; gitToken?: string}
    | undefined {
    const d = this.data.daytona;
    const apiKey = this.decrypt(d?.apiKey);
    if (!apiKey) return undefined;
    const gitToken = this.decrypt(d?.gitToken);

    return {
      apiKey,
      ...(d?.apiUrl && {apiUrl: d.apiUrl}),
      ...(gitToken && {gitToken}),
    };
  }

  /** The model the user picked for observational memory, if it's still enabled. */
  get observerModel(): ModelConfig | undefined {
    return this.model(this.data.observerModelId);
  }

  get models(): readonly ModelConfig[] {
    return this.data.models;
  }

  get credentials(): readonly StoredCredential[] {
    return this.data.credentials;
  }

  model(id: string | null | undefined): ModelConfig | undefined {
    return this.models.find(m => m.id === id);
  }

  /** The model for a thread: its own if it still exists, else the default, else the first enabled. */
  modelFor(id: string | null | undefined): ModelConfig | undefined {
    return (
      this.model(id) ?? this.model(this.data.defaultModelId) ?? this.models[0]
    );
  }

  /**
   * Everything needed to call a model. A credential's key only ever goes to that credential's endpoint:
   * the model's own base URL and the environment are ignored once a credential is chosen,
   * so neither a model nor a stray environment variable can redirect or substitute a saved key.
   */
  connection(
    id: string,
  ):
    | {config: ModelConfig; keys: ModelKeys; env: NodeJS.ProcessEnv}
    | undefined {
    const model = this.model(id);
    if (!model) return undefined;
    const credential = this.data.credentials.find(
      c => c.id === model.credentialId,
    );

    if (!credential) return {config: model, keys: {}, env: process.env};

    return {
      config: {...model, baseURL: credential.baseURL},
      keys: {model: this.decrypt(credential.apiKey)},
      env: {},
    };
  }

  /** Returns the legacy workspace folder, if any, and forgets it. */
  takeLegacyWorkspace(): string | null {
    const dir = this.data.workspace ?? null;

    if (this.data.workspace !== undefined) {
      delete this.data.workspace;
      this.save();
    }

    return dir && existsSync(dir) ? dir : null;
  }

  update(u: SettingsUpdate): void {
    this.refresh();
    if (u.policy !== undefined) this.data.policy = u.policy;
    if (u.network !== undefined) this.data.network = u.network;
    if (u.pushSnapshots !== undefined)
      this.data.pushSnapshots = u.pushSnapshots;
    if (u.memoryAskFirst !== undefined)
      this.data.memoryAskFirst = u.memoryAskFirst;
    if (u.turnHistoryMB !== undefined)
      this.data.turnHistoryMB = u.turnHistoryMB;

    if (
      u.daytonaApiKey !== undefined ||
      u.daytonaApiUrl !== undefined ||
      u.gitToken !== undefined
    ) {
      const d = {...this.data.daytona};

      const set = (field: 'apiKey' | 'gitToken', v: string | null) => {
        if (v?.trim()) d[field] = this.encrypt(v.trim());
        else delete d[field];
      };

      if (u.daytonaApiKey !== undefined) set('apiKey', u.daytonaApiKey);
      if (u.gitToken !== undefined) set('gitToken', u.gitToken);

      if (u.daytonaApiUrl !== undefined) {
        if (u.daytonaApiUrl?.trim()) d.apiUrl = u.daytonaApiUrl.trim();
        else delete d.apiUrl;
      }

      this.data.daytona = d;
    }

    if (u.defaultModelId !== undefined && this.model(u.defaultModelId))
      this.data.defaultModelId = u.defaultModelId;

    for (const key of [
      'smallModelId',
      'subagentModelId',
      'observerModelId',
    ] as const) {
      const id = u[key];
      if (id === undefined) continue;
      if (id !== null && !this.model(id)) throw new Error('Model not found.');
      this.data[key] = id;
    }

    this.save();
  }

  /** Saves a credential and connects the models of its provider that have none yet. */
  addCredential(
    input: CredentialInput,
    providers: Pick<ProviderSummary, 'id' | 'name' | 'adapter' | 'baseURL'>[],
  ): string {
    this.refresh();
    const apiKey = input.apiKey?.trim();
    if (!apiKey) throw new Error('Enter an API key.');
    const provider = providers.find(p => p.id === input.providerId);
    if (!provider && input.providerId !== 'custom')
      throw new Error('Unknown provider.');
    const adapter = provider?.adapter ?? input.adapter ?? 'openai-compatible';
    const baseURL = input.baseURL?.trim() || provider?.baseURL;
    if (adapter === 'openai-compatible' && !baseURL)
      throw new Error('This provider needs a base URL.');
    const problem = baseURL ? baseURLProblem(baseURL) : null;
    if (problem) throw new Error(problem);

    const credential: StoredCredential = {
      id: randomUUID(),
      name: input.name.trim() || provider?.name || 'Custom endpoint',
      providerId: input.providerId,
      adapter,
      baseURL,
      apiKey: this.encrypt(apiKey),
    };

    this.data.credentials.push(credential);

    for (const m of this.data.models) {
      if (
        m.source === 'catalog' &&
        m.providerId === credential.providerId &&
        m.adapter === credential.adapter &&
        !m.credentialId
      ) {
        m.credentialId = credential.id;
      }
    }

    this.save();

    return credential.id;
  }

  updateCredential(id: string, u: CredentialUpdate): void {
    this.refresh();
    const credential = this.data.credentials.find(c => c.id === id);
    if (!credential) throw new Error('Credential not found.');
    if (u.name?.trim()) credential.name = u.name.trim();

    if (
      u.baseURL !== undefined &&
      (u.baseURL.trim() || undefined) !== credential.baseURL
    ) {
      const url = u.baseURL.trim();
      if (!url && credential.adapter === 'openai-compatible')
        throw new Error('This provider needs a base URL.');
      const problem = url ? baseURLProblem(url) : null;
      if (problem) throw new Error(problem);
      // Otherwise the stored key could be pointed at a server it was never meant for.
      if (!u.apiKey?.trim())
        throw new Error(
          "Enter the key again when changing a credential's endpoint.",
        );
      credential.baseURL = url || undefined;
      delete credential.check;
    }

    if (u.apiKey?.trim()) {
      credential.apiKey = this.encrypt(u.apiKey.trim());
      delete credential.check;
    }

    this.save();
  }

  /** Deletes a credential; the models that used it stay enabled but have nothing to connect with. */
  removeCredential(id: string): void {
    this.refresh();
    this.checking.delete(id);
    this.data.credentials = this.data.credentials.filter(c => c.id !== id);
    for (const m of this.data.models)
      if (m.credentialId === id) delete m.credentialId;
    this.save();
  }

  /** Enables models; ones already enabled are skipped. Returns the ids that were added. */
  addModels(inputs: AddModelInput[], catalog: Catalog): string[] {
    this.refresh();
    const added: string[] = [];

    for (const input of inputs) {
      let config: ModelConfig | undefined;

      if (input.kind === 'catalog') {
        config = configFromCatalog(catalog, input.providerId, input.modelId);
        if (!config)
          throw new Error(
            `${input.providerId}/${input.modelId} is not in the model catalog.`,
          );
        const adapter = config.adapter;
        config.credentialId =
          this.checkedCredential(input.credentialId, adapter) ??
          this.data.credentials.find(
            c => c.providerId === config!.providerId && c.adapter === adapter,
          )?.id;
      } else {
        const name = input.name.trim();
        const modelId = input.modelId.trim();
        if (!name || !modelId)
          throw new Error('A custom model needs a name and a model ID.');
        if (!Number.isFinite(input.contextWindow) || input.contextWindow < 1000)
          throw new Error('Context window must be at least 1000 tokens.');
        const credentialId = this.checkedCredential(input.credentialId);
        const credential = this.data.credentials.find(
          c => c.id === credentialId,
        );

        if (!credential)
          throw new Error(
            'Choose a credential for a custom model; it supplies the key and endpoint.',
          );
        config = configFromCustom(`custom/${randomUUID()}`, {
          name,
          modelId,
          adapter: credential.adapter,
          contextWindow: Math.floor(input.contextWindow),
          reasoning: input.reasoning,
        });

        config.credentialId = credential.id;
      }

      if (this.data.models.some(m => m.id === config.id)) continue;
      this.data.models.push(config);
      added.push(config.id);
    }

    this.data.defaultModelId ??= this.data.models[0]?.id ?? null;
    this.save();

    return added;
  }

  updateModel(id: string, u: ModelUpdate): void {
    this.refresh();
    const model = this.data.models.find(m => m.id === id);
    if (!model) throw new Error('Model not found.');

    if (u.effort !== undefined) {
      if (!model.reasoning?.levels.includes(u.effort))
        throw new Error(`${model.name} doesn't support effort "${u.effort}".`);
      model.effort = u.effort;
    }

    if (u.contextLimit !== undefined) {
      if (u.contextLimit === null || u.contextLimit >= model.contextWindow)
        delete model.contextLimit;
      else if (u.contextLimit < 1000)
        throw new Error('Context window must be at least 1000 tokens.');
      else model.contextLimit = Math.floor(u.contextLimit);
    }

    if (u.credentialId !== undefined) {
      const credentialId = this.checkedCredential(
        u.credentialId ?? undefined,
        model.adapter,
      );

      if (credentialId) model.credentialId = credentialId;
      else delete model.credentialId;
    }

    this.save();
  }

  /** Checks a credential exists and, when `adapter` is given, speaks the same API as the model. */
  private checkedCredential(
    id: string | undefined,
    adapter?: AdapterId,
  ): string | undefined {
    if (!id) return undefined;
    const credential = this.data.credentials.find(c => c.id === id);
    if (!credential) throw new Error('Credential not found.');
    if (adapter && credential.adapter !== adapter)
      throw new Error(
        `"${credential.name}" is for a different kind of API than this model.`,
      );

    return id;
  }

  removeModel(id: string): void {
    this.refresh();
    this.data.models = this.data.models.filter(m => m.id !== id);
    if (this.data.defaultModelId === id)
      this.data.defaultModelId = this.data.models[0]?.id ?? null;
    if (this.data.smallModelId === id) this.data.smallModelId = null;
    if (this.data.subagentModelId === id) this.data.subagentModelId = null;
    if (this.data.observerModelId === id) this.data.observerModelId = null;
    this.save();
  }

  /** MCP secrets, for `${NAME}` values in server configs. Values are only decrypted to launch a server. */
  readonly mcpSecrets: SecretStore = {
    names: () => Object.keys(this.data.mcpSecrets ?? {}).sort(),
    get: name => {
      const secrets = this.data.mcpSecrets ?? {};

      return Object.hasOwn(secrets, name)
        ? this.decrypt(secrets[name])
        : undefined;
    },
    set: (name, value) => {
      this.refresh();
      const secrets = {...this.data.mcpSecrets};
      if (value) secrets[name] = this.encrypt(value)!;
      else delete secrets[name];
      this.data.mcpSecrets = secrets;
      this.save();
    },
  };

  readonly mcpAuth: AuthStore = {
    get: key => {
      const saved = this.data.mcpAuth ?? {};

      return Object.hasOwn(saved, key) ? this.decrypt(saved[key]) : undefined;
    },
    set: (key, value) => {
      this.refresh();
      const saved = {...this.data.mcpAuth};
      if (value) saved[key] = this.encrypt(value)!;
      else delete saved[key];
      this.data.mcpAuth = saved;
      this.save();
    },
  };

  toPublic(catalog: Catalog): AppSettings {
    const credentials: CredentialSummary[] = this.data.credentials.map(c => ({
      id: c.id,
      name: c.name,
      providerId: c.providerId,
      providerName:
        catalog[c.providerId]?.name ??
        (c.providerId === 'custom' ? 'Custom endpoint' : c.providerId),
      adapter: c.adapter,
      baseURL: c.baseURL,
      hasKey: Boolean(this.decrypt(c.apiKey)),
      status: this.checking.has(c.id)
        ? 'checking'
        : !c.check
          ? 'untested'
          : c.check.ok
            ? 'connected'
            : 'error',
      statusMessage: c.check?.ok === false ? c.check.message : undefined,
      modelCount: this.data.models.filter(m => m.credentialId === c.id).length,
    }));

    const models: ModelSummary[] = this.data.models.map(config => {
      const connection = this.connection(config.id)!;
      const found = findApiKey(
        connection.config,
        connection.keys,
        connection.env,
      );

      return {
        id: config.id,
        name: config.name,
        providerId: config.providerId,
        providerName: config.providerName,
        modelId: config.modelId,
        source: config.source,
        adapter: config.adapter,
        baseURL: config.baseURL,
        contextWindow: config.contextWindow,
        contextLimit: config.contextLimit ?? null,
        reasoning: config.reasoning,
        effort: validEffort(config.reasoning, config.effort),
        credentialId: config.credentialId ?? null,
        keySource: !found
          ? 'missing'
          : found.source === 'env'
            ? 'env'
            : 'credential',
      };
    });

    return {
      policy: this.data.policy,
      rules: this.rules,
      network: this.network,
      credentials,
      models,
      defaultModelId: this.data.defaultModelId,
      smallModelId: this.smallModel?.id ?? null,
      subagentModelId: this.subagentModel?.id ?? null,
      observerModelId: this.observerModel?.id ?? null,
      pushSnapshots: this.pushSnapshots,
      memoryAskFirst: this.memoryAskFirst,
      turnHistoryMB: this.data.turnHistoryMB ?? 50,
      daytona: {
        hasApiKey: Boolean(this.decrypt(this.data.daytona?.apiKey)),
        apiUrl: this.data.daytona?.apiUrl ?? null,
        hasGitToken: Boolean(this.decrypt(this.data.daytona?.gitToken)),
      },
    };
  }

  /** Credentials with a connection check running; not saved, since a check doesn't outlive the app. */
  private readonly checking = new Set<string>();

  /**
   * What to send a test call through for a credential: one of its models, or else its provider's
   * default catalog model, on the credential's own endpoint and key. Undefined when there's neither.
   */
  credentialProbe(
    id: string,
    catalog: Catalog,
  ): {config: ModelConfig; apiKey: string; fingerprint: string} | undefined {
    const credential = this.data.credentials.find(c => c.id === id);
    const apiKey = this.decrypt(credential?.apiKey);
    if (!credential || !apiKey) return undefined;
    const provider = catalog[credential.providerId];

    const model =
      this.data.models.find(m => m.credentialId === id) ??
      [DEFAULT_MODELS[credential.providerId], provider?.models[0]?.id]
        .filter((m): m is string => Boolean(m))
        .map(m => configFromCatalog(catalog, credential.providerId, m))
        .find(m => m?.adapter === credential.adapter);

    if (!model) return undefined;

    return {
      config: {...model, baseURL: credential.baseURL},
      apiKey,
      fingerprint: `${credential.apiKey}\n${credential.baseURL ?? ''}`,
    };
  }

  /** Marks a check as running, or records how it ended unless the key or endpoint changed meanwhile. */
  setCredentialCheck(
    id: string,
    result: 'checking' | {ok: boolean; message?: string; fingerprint: string},
  ): void {
    if (result === 'checking') {
      this.checking.add(id);

      return;
    }

    this.checking.delete(id);
    this.refresh();
    const credential = this.data.credentials.find(c => c.id === id);
    if (
      !credential ||
      `${credential.apiKey}\n${credential.baseURL ?? ''}` !== result.fingerprint
    )
      return;
    credential.check = result.ok
      ? {ok: true}
      : {ok: false, message: result.message};

    this.save();
  }

  /** Brings older settings up to the credential model. */
  private migrate(): void {
    const catalog = snapshotCatalog();
    const providers = listProviders(catalog);
    const legacy = this.data as StoredSettings & {
      models: (ModelConfig & {apiKey?: string})[];
    };

    if (this.data.version < 2) {
      // Version 1: one key per preset provider and a free-text model spec.
      const keys = this.data.keys ?? {};
      this.data.providerKeys = {};
      for (const provider of PRESET_PROVIDERS)
        if (keys[provider]) this.data.providerKeys[provider] = keys[provider];

      const wanted: ModelConfig[] = [];

      if (this.data.model) {
        try {
          wanted.push(modelFromSpec(catalog, this.data.model));
        } catch {}
      }

      for (const provider of PRESET_PROVIDERS) {
        const hasKey =
          Boolean(keys[provider]) ||
          Boolean(
            catalog[provider]?.env[0] &&
            process.env[catalog[provider]!.env[0]!],
          );

        if (hasKey && !wanted.some(m => m.providerId === provider)) {
          const config = configFromCatalog(
            catalog,
            provider,
            DEFAULT_MODELS[provider]!,
          );

          if (config) wanted.push(config);
        }
      }

      legacy.models = wanted;
      this.data.defaultModelId = wanted[0]?.id ?? null;
    }

    // Versions 1 and 2: provider keys and per-model keys become credentials.
    const credentials: StoredCredential[] = [];

    for (const [providerId, key] of Object.entries(
      this.data.providerKeys ?? {},
    )) {
      const provider = providers.find(p => p.id === providerId);
      if (!provider) continue;
      const credential: StoredCredential = {
        id: randomUUID(),
        name: provider.name,
        providerId,
        adapter: provider.adapter,
        baseURL: provider.baseURL,
        apiKey: key,
      };

      credentials.push(credential);
      for (const m of legacy.models)
        if (m.providerId === providerId) m.credentialId = credential.id;
    }

    for (const m of legacy.models) {
      if (!m.apiKey) continue;
      const credential: StoredCredential = {
        id: randomUUID(),
        name: `${m.name} key`,
        providerId: m.providerId,
        adapter: m.adapter,
        baseURL: m.baseURL,
        apiKey: m.apiKey,
      };

      credentials.push(credential);
      m.credentialId = credential.id;
      delete m.apiKey;
    }

    this.data.credentials = credentials;
    delete this.data.model;
    delete this.data.keys;
    delete this.data.providerKeys;
    this.data.version = VERSION;
    this.save();
  }

  private save(): void {
    writeFileSync(this.file, JSON.stringify(this.data, null, 2), {mode: 0o600});
    this.version = fileVersion(this.file);
  }

  private encrypt(value: string): string | undefined {
    if (!value) return undefined;

    return this.cipher.encrypt(value);
  }

  private decrypt(value: string | undefined): string | undefined {
    if (!value) return undefined;

    try {
      return this.cipher.decrypt(value);
    } catch {
      return undefined;
    }
  }
}
