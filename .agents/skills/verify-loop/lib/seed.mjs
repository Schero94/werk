// Seeding through the app's own API (window.n8nLoop), the same calls the Settings page makes.
// Never writes settings.json or auth.json by hand.
import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

import {LoopctlError} from './instance.mjs';
import {CHECKOUT, mainCheckout, paths} from './state.mjs';

export const FAKE_CREDENTIAL = 'Fake model (loopctl)';

/** Calls window.n8nLoop[method](...args) in the app and returns the result. */
export function call(cdp, method, args = []) {
  return cdp.evaluate(
    `(async () => {
      const api = window.n8nLoop;
      if (typeof api?.[${JSON.stringify(method)}] !== 'function')
        throw new Error('window.n8nLoop has no ' + ${JSON.stringify(method)});
      return api[${JSON.stringify(method)}](...${JSON.stringify(args)});
    })()`,
  );
}

const modelOf = (settings, modelId, credentialId) =>
  settings.models.find(
    m => m.modelId === modelId && m.credentialId === credentialId,
  );

/**
 * The fake profile: one credential on the fake server, `fake-main` for threads and `fake-small` for titles,
 * summaries, memory and subagents. Policy `auto`. Safe to run again: it reuses what's there.
 */
export async function seedFake(cdp, fakePort) {
  const baseURL = `http://127.0.0.1:${fakePort}/v1`;
  let s = await call(cdp, 'getSettings');
  let cred = s.credentials.find(c => c.name === FAKE_CREDENTIAL);

  if (!cred) {
    s = await call(cdp, 'addCredential', [
      {
        name: FAKE_CREDENTIAL,
        providerId: 'custom',
        adapter: 'openai-compatible',
        baseURL,
        apiKey: 'fake',
      },
    ]);

    cred = s.credentials.find(c => c.name === FAKE_CREDENTIAL);
  } else if (cred.baseURL !== baseURL) {
    // Same data folder, new port after a relaunch.
    s = await call(cdp, 'updateCredential', [
      cred.id,
      {baseURL, apiKey: 'fake'},
    ]);
  }

  const missing = ['fake-main', 'fake-small'].filter(
    id => !modelOf(s, id, cred.id),
  );

  if (missing.length)
    s = await call(cdp, 'addModels', [
      missing.map(modelId => ({
        kind: 'custom',
        name: modelId === 'fake-main' ? 'Fake main' : 'Fake small',
        modelId,
        credentialId: cred.id,
        contextWindow: 200_000,
        reasoning: [],
      })),
    ]);

  const main = modelOf(s, 'fake-main', cred.id);
  const small = modelOf(s, 'fake-small', cred.id);

  await call(cdp, 'selectModel', [main.id]);
  s = await call(cdp, 'updateSettings', [
    {
      smallModelId: small.id,
      subagentModelId: small.id,
      observerModelId: small.id,
      policy: 'auto',
    },
  ]);

  return {
    credentialId: cred.id,
    baseURL,
    mainModelId: main.id,
    smallModelId: small.id,
    policy: s.policy,
  };
}

export function loadProfiles() {
  for (const root of [CHECKOUT, mainCheckout()]) {
    const file = join(root, '.n8n-loop', 'verify', 'models.json');

    if (existsSync(file))
      return {file, ...JSON.parse(readFileSync(file, 'utf8'))};
  }

  return {
    file: null,
    default: 'fake',
    profiles: [{name: 'fake', provider: 'fake'}],
  };
}

/** Seeds a models.json profile as a credential plus its models, and selects the first one. */
export async function seedProfile(cdp, name, fakePort) {
  const {file, profiles} = loadProfiles();
  const profile = profiles.find(p => p.name === name);

  if (!profile)
    throw new LoopctlError(
      `no profile "${name}" in ${file ?? 'models.json (none found)'}`,
      {profiles: profiles.map(p => p.name)},
    );

  if (profile.provider === 'fake')
    return {profile: name, ...(await seedFake(cdp, fakePort))};

  const key = profile.key || (profile.keyEnv && process.env[profile.keyEnv]);

  if (!key)
    throw new LoopctlError(
      `blocked: profile "${name}" has no key: set ${profile.keyEnv ?? 'a key env var'} or "key" in ${file}`,
      {profile: name, keyEnv: profile.keyEnv},
    );

  const custom = profile.provider === 'custom';
  const credName = `${name} (loopctl)`;
  let s = await call(cdp, 'getSettings');
  let cred = s.credentials.find(c => c.name === credName);

  if (!cred) {
    s = await call(cdp, 'addCredential', [
      {
        name: credName,
        providerId: profile.provider,
        ...(custom ? {adapter: profile.adapter ?? 'openai-compatible'} : {}),
        ...(profile.baseURL ? {baseURL: profile.baseURL} : {}),
        apiKey: key,
      },
    ]);

    cred = s.credentials.find(c => c.name === credName);
  }

  const wanted = (profile.models ?? []).filter(m => m.model);

  if (!wanted.length)
    throw new LoopctlError(`profile "${name}" lists no model ids`);

  const toAdd = wanted.filter(m => !modelOf(s, m.model, cred.id));

  if (toAdd.length)
    s = await call(cdp, 'addModels', [
      toAdd.map(m =>
        custom
          ? {
              kind: 'custom',
              name: m.name ?? m.model,
              modelId: m.model,
              credentialId: cred.id,
              contextWindow: m.contextWindow ?? 128_000,
              reasoning: m.reasoning ?? [],
            }
          : {
              kind: 'catalog',
              providerId: profile.provider,
              modelId: m.model,
              credentialId: cred.id,
            },
      ),
    ]);

  const seeded = [];

  for (const m of wanted) {
    const model = modelOf(s, m.model, cred.id);

    if (!model)
      throw new LoopctlError(
        `profile "${name}": model "${m.model}" wasn't added (unknown to ${profile.provider}?)`,
      );

    const update = {};
    if (m.effort) update.effort = m.effort;
    if (m.contextLimit) update.contextLimit = m.contextLimit;
    if (Object.keys(update).length)
      s = await call(cdp, 'updateModel', [model.id, update]);
    seeded.push({id: model.id, model: m.model, ...update});
  }

  await call(cdp, 'selectModel', [seeded[0].id]);

  return {profile: name, credentialId: cred.id, models: seeded};
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Makes repos/<name> a git repo with one commit (optionally with files copied in) and adds it as a project. */
export async function seedProject(cdp, name, {files} = {}) {
  if (!/^[\w.-]+$/.test(name))
    throw new LoopctlError('a project name is letters, digits, . _ - only');

  const dir = join(paths.repos, name);
  const ws0 = await call(cdp, 'getWorkspace');

  if (ws0.projects.some(p => p.name === name))
    throw new LoopctlError(`project "${name}" exists already`, {path: dir});

  mkdirSync(dir, {recursive: true});
  if (files) cpSync(files, dir, {recursive: true});
  if (!existsSync(join(dir, 'README.md')) && !files)
    execFileSync('sh', ['-c', `printf '# ${name}\\n' > README.md`], {cwd: dir});
  if (!existsSync(join(dir, '.git'))) git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['add', '-A']);
  git(dir, [
    '-c',
    'user.name=loopctl',
    '-c',
    'user.email=loopctl@example.invalid',
    'commit',
    '-qm',
    'Initial commit',
  ]);

  await call(cdp, 'createProject', [
    {name, sources: [{kind: 'folder', path: dir}]},
  ]);

  const ws = await call(cdp, 'getWorkspace');
  const project = ws.projects.find(p => p.name === name);

  return {project: project?.id, name, path: dir};
}

export async function seedSettings(cdp, json) {
  let update;

  try {
    update = JSON.parse(json);
  } catch {
    throw new LoopctlError('seed settings takes a JSON object');
  }

  const s = await call(cdp, 'updateSettings', [update]);

  return Object.fromEntries(Object.keys(update).map(k => [k, s[k]]));
}
