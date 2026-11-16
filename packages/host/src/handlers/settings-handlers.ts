import {
  listProviders,
  minimalReasoning,
  resolveModel,
  testModelConnection,
} from '@n8n-loop/core';
import type {SettingsRequest} from '@n8n-loop/protocol';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {PRESET_PROVIDERS} from '../stores/settings-store';

type SettingsHandlers = Pick<
  Handlers,
  | 'getSettings'
  | 'updateSettings'
  | 'getCatalog'
  | 'getProviders'
  | 'addCredential'
  | 'updateCredential'
  | 'removeCredential'
  | 'testCredential'
  | 'testModelKey'
  | 'addModels'
  | 'updateModel'
  | 'removeModel'
  | 'selectModel'
  | 'settings'
>;

/**
 * Applies a settings change from any client: the settings page, a proposal card, or the agent's tool.
 * Sessions it affects pick it up from their next message.
 */
export function applySettings(ctx: AppContext, req: SettingsRequest): void {
  const {settings, store, threads} = ctx;
  // A new or replaced key is checked straight away, so its card can say whether it works.
  let checkSoon: string | undefined;

  switch (req.type) {
    case 'settings.setPolicy':
      settings.update({policy: req.policy});
      // Threads that follow the app's policy switch from their next action, even mid-turn.
      threads.applyPolicy();
      break;

    case 'settings.setThreadAccess':
      setThreadAccess(ctx, req);
      break;

    case 'settings.addRule':
      settings.addRules([req.rule]);
      break;
    case 'settings.removeRule':
      settings.removeRule(req.rule);
      break;
    case 'settings.selectModel':
      if (!settings.model(req.modelId)) throw new Error('Model not found.');
      if (req.threadId && !store.thread(req.threadId))
        throw new Error('Thread not found.');
      if (req.effort !== undefined)
        settings.updateModel(req.modelId, {effort: req.effort});
      settings.update({defaultModelId: req.modelId});
      if (req.threadId)
        store.updateThread(req.threadId, {modelId: req.modelId});
      break;

    case 'settings.setThreadContext': {
      const thread = store.thread(req.threadId);
      if (!thread) throw new Error('Thread not found.');
      const model = settings.modelFor(thread.modelId);
      // Kept even at the full window, since it then overrides a lower cap set on the model.
      const limit =
        req.contextLimit === null || !model
          ? undefined
          : Math.min(req.contextLimit, model.contextWindow);

      store.updateThread(req.threadId, {contextLimit: limit});
      break;
    }

    case 'settings.addModels':
      settings.addModels(req.models, ctx.catalog);
      break;
    case 'settings.updateModel':
      settings.updateModel(req.modelId, req.update);
      break;
    case 'settings.removeModel':
      settings.removeModel(req.modelId);
      break;
    case 'settings.addCredential':
      checkSoon = settings.addCredential(
        req.credential,
        listProviders(ctx.catalog),
      );

      break;
    case 'settings.updateCredential':
      settings.updateCredential(req.credentialId, req.update);
      if (req.update.apiKey?.trim()) checkSoon = req.credentialId;
      break;
    case 'settings.removeCredential':
      settings.removeCredential(req.credentialId);
      break;
  }

  // Picking a model only changes the thread's; a new effort applies wherever the model runs.
  if (req.type === 'settings.selectModel' && req.effort === undefined) {
    if (req.threadId) threads.invalidate(req.threadId);
  } else if (
    req.type === 'settings.setThreadContext' ||
    req.type === 'settings.setThreadAccess'
  ) {
    // A new network needs a new sandbox; the policy has already reached the live session.
    threads.invalidate(req.threadId);
  } else {
    threads.invalidateAll();
  }

  if (checkSoon) startCredentialCheck(ctx, checkSoon);

  // Settings don't change what the thread did, so its events stay out of the push.
  ctx.broadcastSession(false);
  ctx.broadcastSettings();
}

/** An automation's run keeps its own policy and network; the composer changes them on the thread alone. */
function setThreadAccess(
  {store, threads}: AppContext,
  req: Extract<SettingsRequest, {type: 'settings.setThreadAccess'}>,
): void {
  if (!store.thread(req.threadId)) throw new Error('Thread not found.');
  store.updateThread(req.threadId, {
    ...(req.policy && {policy: req.policy}),
    ...(req.network && {network: req.network}),
  });

  // The policy reaches the live session at once, so a waiting turn's next action follows it.
  if (req.policy) threads.applyPolicy(req.threadId);
}

/**
 * Sends a tiny test call through a credential and records the outcome as its status, broadcasting
 * as it starts and ends. Returns at once; a credential with no model to test with stays untested.
 */
export function startCredentialCheck(ctx: AppContext, id: string): void {
  const {settings} = ctx;
  const probe = settings.credentialProbe(id, ctx.catalog);
  if (!probe) return;
  settings.setCredentialCheck(id, 'checking');

  void testModelConnection(
    resolveModel(minimalReasoning(probe.config), {model: probe.apiKey}, {}),
  )
    .then(
      () => ({ok: true}),
      (err: unknown) => ({
        ok: false,
        message: err instanceof Error ? err.message : 'The check failed.',
      }),
    )
    .then(result => {
      settings.setCredentialCheck(id, {
        ...result,
        fingerprint: probe.fingerprint,
      });

      ctx.broadcastSettings();
    });
}

export function settingsHandlers(ctx: AppContext): SettingsHandlers {
  const {settings, store} = ctx;
  const publicSettings = () => settings.toPublic(ctx.catalog);

  const apply = (req: SettingsRequest) => {
    applySettings(ctx, req);

    return publicSettings();
  };

  return {
    getSettings() {
      ctx.syncFromDisk();

      return publicSettings();
    },

    settings: apply,

    updateSettings({policy, defaultModelId, ...rest}) {
      // Policy and the default model have their own paths below; everything else goes straight to the store, so a
      // new field in SettingsUpdate is saved without being listed here.
      if (Object.values(rest).some(v => v !== undefined)) {
        settings.update(rest);

        // Sessions build their subagent tool and memory, and their models, when they're created.
        ctx.threads.invalidateAll();
        ctx.broadcastSession(false);
        ctx.broadcastSettings();
      }

      if (policy !== undefined)
        applySettings(ctx, {type: 'settings.setPolicy', policy});
      if (defaultModelId !== undefined)
        applySettings(ctx, {
          type: 'settings.selectModel',
          modelId: defaultModelId,
        });

      return publicSettings();
    },

    // Preset providers, plus any provider the user has a credential for, can have models added from the catalog.
    getCatalog() {
      const ids = new Set<string>(PRESET_PROVIDERS);
      for (const c of settings.credentials) ids.add(c.providerId);

      return [...ids].flatMap(id => {
        const p = ctx.catalog[id];
        if (!p) return [];
        const models = p.models.map(
          ({id, name, contextWindow, reasoning, cost, releaseDate, lab}) => ({
            id,
            name,
            contextWindow,
            reasoning,
            cost,
            releaseDate,
            lab,
          }),
        );

        return [{id: p.id, name: p.name, models}];
      });
    },

    getProviders: () =>
      listProviders(ctx.catalog).map(({id, name, adapter, baseURL, env}) => ({
        id,
        name,
        adapter,
        baseURL,
        envKey: env[0],
        modelCount: ctx.catalog[id]?.models.length ?? 0,
        docUrl: ctx.catalog[id]?.docUrl,
      })),

    addCredential: credential =>
      apply({type: 'settings.addCredential', credential}),
    updateCredential: (credentialId, update) =>
      apply({type: 'settings.updateCredential', credentialId, update}),
    removeCredential: credentialId =>
      apply({type: 'settings.removeCredential', credentialId}),
    testCredential(credentialId) {
      settings.refresh();
      if (!settings.credentials.some(c => c.id === credentialId))
        throw new Error('Credential not found.');
      startCredentialCheck(ctx, credentialId);

      return publicSettings();
    },
    async testModelKey(modelId, apiKey) {
      settings.refresh();
      const connection = settings.connection(modelId);
      if (!connection) throw new Error('Model not found.');
      const config = {...connection.config};
      await testModelConnection(
        resolveModel(minimalReasoning(config), {model: apiKey}, {}),
      );

      // Don't overwrite a connection changed in Settings (or another window) while the test was running.
      settings.refresh();
      const current = settings.connection(modelId);

      if (
        !current ||
        current.config.credentialId !== config.credentialId ||
        current.config.baseURL !== config.baseURL ||
        current.config.adapter !== config.adapter ||
        current.config.modelId !== config.modelId ||
        current.keys.model !== connection.keys.model
      ) {
        throw new Error(
          "The model's connection changed during the test. Try again.",
        );
      }

      if (config.credentialId) {
        settings.updateCredential(config.credentialId, {apiKey});
      } else {
        const credentialId = settings.addCredential(
          {
            name: `${config.providerName} key`,
            providerId: config.providerId,
            adapter: config.adapter,
            baseURL: config.baseURL,
            apiKey,
          },
          listProviders(ctx.catalog),
        );

        settings.updateModel(modelId, {credentialId});
      }

      ctx.threads.invalidateAll();
      // No session broadcast: reloading the transcript would remount the card and lose its inline result.
      ctx.broadcastSettings();

      return publicSettings();
    },
    addModels: models => apply({type: 'settings.addModels', models}),
    updateModel: (modelId, update) =>
      apply({type: 'settings.updateModel', modelId, update}),
    removeModel: modelId => apply({type: 'settings.removeModel', modelId}),
    selectModel: modelId =>
      apply({
        type: 'settings.selectModel',
        modelId,
        ...(store.activeThreadId ? {threadId: store.activeThreadId} : {}),
      }),
  };
}
