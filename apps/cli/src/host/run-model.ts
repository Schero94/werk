import type {HostClient} from '@n8n-loop/host';

/**
 * The model a run starts on: `--model` (else `LOOP_MODEL`), by name or id as the host knows it. A
 * `<provider>/<model>` it doesn't know yet is added as the app's Settings page adds one, so a fresh `--data-dir` runs
 * with nothing but flags and the environment (Terminal-Bench): from the catalog, keyed by the provider's environment
 * variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`…), as the app reads it. With `--base-url`, through a connection to
 * that endpoint, keyed by the same variable or by nothing, for a proxy that holds the key; a model the catalog doesn't
 * have is then added as a custom one.
 */
export async function modelForRun(
  client: HostClient,
  {
    model,
    baseUrl,
    env,
  }: {model?: string; baseUrl?: string; env: NodeJS.ProcessEnv},
): Promise<string | undefined> {
  const wanted = model ?? env.LOOP_MODEL;

  if (!wanted) {
    if (baseUrl)
      throw new Error('--base-url needs --model <provider>/<model>.');

    return undefined;
  }

  let settings = await client.invoke('getSettings');
  const lower = wanted.toLowerCase();
  const known = settings.models.some(
    m => m.id === wanted || m.name.toLowerCase() === lower,
  );

  const cut = wanted.indexOf('/');
  if ((known && !baseUrl) || cut < 1) return wanted;

  const providerId = wanted.slice(0, cut);
  const modelId = wanted.slice(cut + 1);
  const provider = (await client.invoke('getProviders')).find(
    p => p.id === providerId,
  );

  const key = (provider?.envKey && env[provider.envKey]) || undefined;
  let credentialId: string | undefined;

  if (baseUrl) {
    const name = `loop --base-url ${baseUrl}`;
    credentialId = settings.credentials.find(c => c.name === name)?.id;

    if (!credentialId) {
      settings = await client.invoke('addCredential', {
        name,
        ...(provider
          ? {providerId}
          : {providerId: 'custom', adapter: 'openai-compatible'}),
        baseURL: baseUrl,
        apiKey: key ?? 'none',
      });

      credentialId = settings.credentials.find(c => c.name === name)?.id;
    }
  } else if (!provider) {
    return wanted;
  }

  const found = () =>
    settings.models.find(
      m =>
        m.id === wanted ||
        (m.modelId === modelId &&
          (m.providerId === providerId || m.source === 'custom')),
    );

  if (!found()) {
    try {
      settings = await client.invoke('addModels', [
        {
          kind: 'catalog',
          providerId,
          modelId,
          ...(credentialId && {credentialId}),
        },
      ]);
    } catch (err) {
      if (!credentialId) throw err;
      settings = await client.invoke('addModels', [
        {
          kind: 'custom',
          name: wanted,
          modelId,
          credentialId,
          contextWindow: 200_000,
          reasoning: [],
        },
      ]);
    }
  }

  const added = found();
  if (!added) throw new Error(`Couldn't add the model ${wanted}.`);

  // A model the data folder had, now on this endpoint.
  if (credentialId && added.credentialId !== credentialId)
    await client.invoke('updateModel', added.id, {credentialId});

  return added.id;
}
