import type {ImportScan} from '@n8n-loop/protocol/host-api/imports';
import type {
  AppSettings,
  CatalogModelSummary,
  ProviderSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowRightIcon,
  CircleAlertIcon,
  Loader2Icon,
  MoonIcon,
  ShieldCheckIcon,
  SunIcon,
} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useState} from 'react';

import {Logo} from '@/components/logo';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {ProviderCard} from '@/features/settings/provider-card';
import {
  quietOthers,
  RECOMMENDED_PROVIDER,
} from '@/features/settings/recommended-provider';
import {host, local} from '@/lib/host';
import {type ColorMode, getColorMode, setThemePreference} from '@/lib/theme';
import {cn} from '@/lib/utils';

import {PRIMARY_ACTION, TEXT_ACTION} from './actions';
import {BackLink} from './back-link';
import {defaultModel, MAJOR_PROVIDERS} from './default-model';
import {FeatureSlides} from './feature-slides';
import {hasNewItems} from './import-choices';
import {ImportStep} from './import-step';

/** A catalog provider id, or `local` for a custom OpenAI-compatible endpoint. */
type ProviderId = string;

/** The providers shown as cards, matching the ones pinned on the Models page; the rest sit behind "Other provider". */
const PINNED: {
  id: ProviderId;
  name: string;
  hint: string;
  keyUrl?: string;
}[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    hint: 'Claude Opus, Sonnet, Haiku',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    hint: 'GPT-6 family',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'google',
    name: 'Google',
    hint: 'Gemini 4 & Flash',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    hint: 'Hundreds of models, one key',
    keyUrl: 'https://openrouter.ai/keys',
  },
];

const LOCAL = 'local';

const isMajor = (id: ProviderId) =>
  (MAJOR_PROVIDERS as readonly string[]).includes(id);

/** The window a custom local model gets until the user sets it in Settings. */
const LOCAL_CONTEXT = 32_768;

type StepId = 'welcome' | 'appearance' | 'connect' | 'model' | 'import';
const STEP_INFO: Record<StepId, {label: string; note: string}> = {
  welcome: {label: 'Welcome', note: 'What n8n Loop is'},
  appearance: {label: 'Appearance', note: 'Light or dark'},
  connect: {label: 'Connect', note: 'A model provider'},
  model: {label: 'Model', note: 'Your default'},
  import: {label: 'Import', note: 'Your existing setup'},
};

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

/**
 * First-run setup: connect a provider and get a model (picked for the major providers, chosen for the rest), offer to
 * bring over what other coding agents on this computer have set up, then open the Personal workspace (made if it
 * doesn't exist) and land on Home. Writes through the same calls as Settings, so leaving halfway keeps what was set up.
 */
export function Onboarding({
  settings,
  onSettings,
  onDone,
  initialStep = 'welcome',
}: {
  settings: AppSettings;
  onSettings: (s: AppSettings) => void;
  onDone: () => void;
  /** Where setup opens; previews jump straight to a step. */
  initialStep?: StepId;
}) {
  const [provider, setProvider] = useState<ProviderId>('anthropic');
  const [key, setKey] = useState('');
  const [baseURL, setBaseURL] = useState('http://localhost:11434/v1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [credentialId, setCredentialId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogModelSummary[]>([]);
  const [modelId, setModelId] = useState('');
  const [connectedModel, setConnectedModel] = useState<string | null>(null);
  const [catalogProviders, setCatalogProviders] = useState<ProviderSummary[]>(
    [],
  );

  const [mode, setMode] = useState<ColorMode>(getColorMode);

  const pickMode = (m: ColorMode) => {
    setThemePreference(m);
    setMode(m);
  };

  const [showOthers, setShowOthers] = useState(false);
  const [query, setQuery] = useState('');
  /** The provider picked from the full list, kept as a card beside the pinned ones. */
  const [extra, setExtra] = useState<ProviderId | null>(null);

  /** What other coding agents here have to bring over; looked up at once, so it's known by the time a model is set. */
  const [scan, setScan] = useState<ImportScan | null>(null);

  useEffect(() => {
    void host.getProviders().then(setCatalogProviders);
    // Only a host on this computer can read the other agents' files. Without a scan the step is left out.
    void local()
      ?.scanImports()
      .then(setScan)
      .catch(() => {});
  }, []);

  // What is already here is listed on the step, but isn't a reason to show it.
  const canImport = scan !== null && hasNewItems(scan);

  const needsModel = !isMajor(provider);
  const steps: StepId[] = [
    'welcome',
    'appearance',
    'connect',
    ...(needsModel ? (['model'] as const) : []),
    ...(canImport ? (['import'] as const) : []),
  ];

  const [current, setCurrent] = useState<StepId>(initialStep);
  const index = steps.indexOf(current);
  const pinned = PINNED.filter(
    p => p.id !== 'openrouter' || catalogProviders.some(c => c.id === p.id),
  );

  const pinnedInfo = PINNED.find(p => p.id === provider);
  const info = {
    name:
      provider === LOCAL
        ? 'Custom'
        : (pinnedInfo?.name ??
          catalogProviders.find(p => p.id === provider)?.name ??
          provider),
    keyUrl: pinnedInfo?.keyUrl,
  };

  const others = catalogProviders.filter(p => !PINNED.some(x => x.id === p.id));

  const card = (p: ProviderSummary) => ({
    id: p.id,
    name: p.name,
    detail: `${p.modelCount} ${p.modelCount === 1 ? 'model' : 'models'}`,
  });

  const customCard = {
    id: LOCAL,
    name: 'Custom',
    detail: 'Ollama, LM Studio, vLLM…',
  };

  const pinnedCards = pinned.map(p => ({
    id: p.id,
    name: p.name,
    detail: p.hint,
  }));

  // Pinned, plus the last provider chosen from the full list; it stays even after switching back to a pinned one.
  const extraSummary = catalogProviders.find(p => p.id === extra);
  const shownCards = [
    ...pinnedCards,
    ...(extra === LOCAL
      ? [customCard]
      : extraSummary
        ? [card(extraSummary)]
        : []),
  ];

  const q = query.trim().toLowerCase();
  const allProviders = [...pinnedCards, ...others.map(card), customCard].filter(
    p => !q || `${p.name} ${p.id}`.toLowerCase().includes(q),
  );

  const pickProvider = (id: ProviderId) => {
    if (id === provider) return;
    resetConnection();
    setProvider(id);
    setKey('');
    if (!PINNED.some(p => p.id === id)) setExtra(id);
  };

  /**
   * Opens the Personal workspace (making it when missing) and hands over to Home. A remote host has no folder of its own
   * for one (its projects are git repositories), so there Home starts with no project.
   */
  const finish = async () => {
    if (local()) await host.createPersonalProject();
    onDone();
  };

  /**
   * Leaves setup from the first screen. Home still opens on the Personal project, so there is somewhere to start a
   * thread; if it can't be made, setup is left all the same.
   */
  const skip = async () => {
    setBusy(true);
    await finish().catch(onDone);
  };

  /** Once a model is set: on to the import step when there is something to import, else done. */
  const afterModel = async () => {
    if (canImport) setCurrent('import');
    else await finish();
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);

    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  /** Adds a model on the new credential and makes it the default. */
  const enableModel = async (
    input: Parameters<typeof host.addModels>[0][number],
    credential: string,
  ) => {
    let s = await host.addModels([input]);
    const added = s.models.find(
      m => m.credentialId === credential && m.modelId === input.modelId,
    );

    if (added) s = await host.updateSettings({defaultModelId: added.id});
    onSettings(s);

    return added?.name ?? input.modelId;
  };

  /**
   * A new credential once its test call has ended. The host starts the call when the credential is saved and reports
   * it as the credential's status; one with no model to test with stays untested and is taken as it is.
   */
  const checked = async (id: string) => {
    // The test call gives up after 30 seconds by itself.
    const deadline = Date.now() + 40_000;

    for (;;) {
      const s = await host.getSettings();
      const credential = s.credentials.find(c => c.id === id);

      if (credential?.status !== 'checking' || Date.now() > deadline) {
        onSettings(s);

        return credential;
      }

      await new Promise(r => setTimeout(r, 300));
    }
  };

  const connect = () =>
    run(async () => {
      const before = new Set(settings.credentials.map(c => c.id));
      const s =
        provider === 'local'
          ? await host.addCredential({
              name: 'Custom',
              providerId: 'custom',
              adapter: 'openai-compatible',
              baseURL: baseURL.trim(),
              // Local servers rarely check the key, but a credential needs one.
              apiKey: key.trim() || 'local',
            })
          : await host.addCredential({
              name: info.name,
              providerId: provider,
              apiKey: key.trim(),
            });

      onSettings(s);
      const added = s.credentials.find(c => !before.has(c.id));
      const credential = added && (await checked(added.id));
      if (!credential)
        throw new Error(
          "The key was saved, but n8n Loop couldn't find it again. Check Settings → Models.",
        );

      // A key that doesn't work isn't kept: trying again starts clean, and skipping leaves nothing broken behind.
      if (credential.status === 'error' || credential.status === 'checking') {
        onSettings(await host.removeCredential(credential.id));

        throw new Error(
          credential.status === 'checking'
            ? 'The connection test timed out. Try again.'
            : (credential.statusMessage ?? 'The connection test failed.'),
        );
      }

      setCredentialId(credential.id);

      if (provider === 'local') {
        setCurrent('model');

        return;
      }

      const models =
        (await host.getCatalog()).find(p => p.id === provider)?.models ?? [];

      const pick = defaultModel(provider, models);

      if (needsModel) {
        setCatalog(models);
        setModelId(pick?.id ?? '');
        setCurrent('model');

        return;
      }

      if (!pick)
        throw new Error(
          `No ${info.name} models are available yet. Add one in Settings → Models.`,
        );
      setConnectedModel(
        await enableModel(
          {
            kind: 'catalog',
            providerId: provider,
            modelId: pick.id,
            credentialId: credential.id,
          },
          credential.id,
        ),
      );

      // Let "Connected" show for a beat, then move on by itself.
      await new Promise(r => setTimeout(r, 700));
      await afterModel();
    });

  const chooseModel = () =>
    run(async () => {
      if (!credentialId || !modelId.trim()) return;
      await enableModel(
        provider === 'local'
          ? {
              kind: 'custom',
              name: modelId.trim(),
              modelId: modelId.trim(),
              credentialId,
              contextWindow: LOCAL_CONTEXT,
              reasoning: [],
            }
          : {kind: 'catalog', providerId: provider, modelId, credentialId},
        credentialId,
      );

      await afterModel();
    });

  const connected =
    connectedModel !== null || (credentialId !== null && needsModel);

  // Once a major provider connects, onboarding finishes by itself; until then the form stays editable.
  const locked = busy || connectedModel !== null;

  /** Changing the provider, URL or key after connecting drops the saved credential so Connect starts over. */
  const resetConnection = () => {
    setError(null);
    if (!credentialId) return;
    const stale = credentialId;
    setCredentialId(null);
    setCatalog([]);
    setModelId('');
    void host
      .removeCredential(stale)
      .then(onSettings)
      .catch(() => {});
  };

  return (
    <div className="flex h-full text-body [background:var(--canvas-image),var(--color-canvas)]">
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
        <div className="flex h-14 shrink-0 items-end justify-center [-webkit-app-region:drag]">
          <Progress steps={steps} index={index} />
        </div>
        <div
          key={current}
          // While browsing every provider the page stops growing, so the grid fills the window and scrolls inside it.
          className={cn(
            'mx-auto flex w-full max-w-[560px] flex-1 animate-in flex-col px-10 pt-[12vh] pb-10 duration-200 fade-in',
            current === 'connect' && showOthers && 'min-h-0',
          )}
        >
          {current === 'welcome' && (
            <>
              <Logo size={80} animated />
              <h1 className="mt-5 type-h1 text-ink">Hi there, I'm n8n Loop</h1>
              <p className="mt-2 type-body text-muted-ink">
                I'll help you with your everyday work. Hand your tasks over to
                me and I'll get them done.
              </p>
              <Footer>
                <Button
                  size="lg"
                  disabled={busy}
                  className={TEXT_ACTION}
                  onClick={() => void skip()}
                >
                  Skip setup
                </Button>
                <Button
                  size="lg"
                  className={PRIMARY_ACTION}
                  onClick={() => setCurrent('appearance')}
                >
                  Get started <ArrowRightIcon />
                </Button>
              </Footer>
            </>
          )}

          {current === 'appearance' && (
            <>
              <BackLink onClick={() => setCurrent('welcome')} />
              <h1 className="type-h2 text-ink">Choose your look</h1>
              <p className="mt-2 type-body text-muted-ink">
                Light or dark. You can change it any time in Settings.
              </p>
              <div
                role="group"
                aria-label="Appearance"
                className="mt-6 grid grid-cols-3 gap-2"
              >
                {(
                  [
                    ['light', 'Light', 'Bright surfaces', SunIcon],
                    ['dark', 'Dark', 'Easy on the eyes', MoonIcon],
                  ] as const
                ).map(([id, label, detail, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={mode === id}
                    onClick={() => pickMode(id)}
                    className={cn(
                      'flex w-full flex-col gap-3 rounded-(--radius-card) border p-3.5 text-left transition-colors duration-(--duration-fast) focus-visible:outline-2 focus-visible:outline-ring',
                      mode === id
                        ? 'border-ink bg-selected'
                        : 'border-hairline hover:border-hairline-strong hover:bg-floor-hover',
                    )}
                  >
                    <span className="flex size-8 items-center justify-center rounded-(--radius-md) border border-hairline text-ink">
                      <Icon className="size-4" />
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate type-small font-medium text-ink">
                        {label}
                      </span>
                      <span className="truncate type-caption text-muted-ink">
                        {detail}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
              <Footer>
                <Button
                  size="lg"
                  className={PRIMARY_ACTION}
                  onClick={() => setCurrent('connect')}
                >
                  Continue <ArrowRightIcon />
                </Button>
              </Footer>
            </>
          )}

          {current === 'connect' && (
            <>
              {/* From the full provider list, back is to the cards; from there, to the step before. */}
              <BackLink
                onClick={() => {
                  if (!showOthers) return setCurrent('appearance');
                  setShowOthers(false);
                  setQuery('');
                }}
              />
              <h1 className="type-h2 text-ink">Connect a model provider</h1>
              <p className="mt-2 type-body text-muted-ink">
                Pick one to start. You can add others later.
              </p>
              {showOthers ? (
                <>
                  <div className="mt-6 flex items-center gap-2">
                    <Input
                      autoFocus
                      className="ml-auto h-8 w-48"
                      placeholder="Search providers"
                      aria-label="Search providers"
                      value={query}
                      spellCheck={false}
                      onChange={e => setQuery(e.target.value)}
                    />
                  </div>
                  <div className="mt-3 grid min-h-0 flex-1 auto-rows-min grid-cols-3 gap-2 overflow-y-auto">
                    {allProviders.map(p => (
                      <ProviderCard
                        key={p.id}
                        providerId={p.id}
                        name={p.name}
                        detail={p.detail}
                        selected={p.id === provider}
                        disabled={locked}
                        recommended={p.id === RECOMMENDED_PROVIDER}
                        quiet={quietOthers(allProviders, p.id, provider)}
                        onOpen={() => {
                          pickProvider(p.id);
                          setShowOthers(false);
                          setQuery('');
                        }}
                      />
                    ))}
                    {allProviders.length === 0 && (
                      <p className="col-span-3 type-caption text-muted-ink">
                        No providers match “{query.trim()}”.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div
                    className="mt-6 grid gap-2"
                    style={{
                      gridTemplateColumns: `repeat(${shownCards.length}, minmax(0, 1fr))`,
                    }}
                  >
                    {shownCards.map(p => (
                      <ProviderCard
                        key={p.id}
                        providerId={p.id}
                        name={p.name}
                        detail={p.detail}
                        selected={p.id === provider}
                        disabled={locked}
                        recommended={p.id === RECOMMENDED_PROVIDER}
                        quiet={quietOthers(shownCards, p.id, provider)}
                        onOpen={() => pickProvider(p.id)}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => setShowOthers(true)}
                    className="mt-3 self-start type-caption text-muted-ink transition-colors hover:text-ink disabled:opacity-50"
                  >
                    All providers →
                  </button>
                </>
              )}
              {/* Browsing the full list is only for choosing; picking a card brings the key form back. */}
              {!showOthers && (
                <>
                  {provider === 'local' && (
                    <>
                      <FieldLabel>
                        Base URL (any OpenAI-compatible API)
                      </FieldLabel>
                      <Input
                        className="h-10 font-mono"
                        placeholder="http://localhost:11434/v1"
                        value={baseURL}
                        disabled={locked}
                        onChange={e => {
                          resetConnection();
                          setBaseURL(e.target.value);
                        }}
                      />
                    </>
                  )}
                  <div className="mt-5 mb-1.5 flex justify-between type-caption text-muted-ink">
                    <span className="flex items-center gap-1">
                      {provider === 'local' ? 'API key (optional)' : 'API key'}
                      <Tooltip>
                        <TooltipTrigger
                          aria-label="How your key is stored"
                          className="flex size-5 items-center justify-center rounded text-muted-soft transition-colors hover:bg-floor-hover hover:text-ink"
                        >
                          <ShieldCheckIcon className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipContent>
                          Private to this device: encrypted, never shared.
                        </TooltipContent>
                      </Tooltip>
                    </span>
                    {info.keyUrl && (
                      <a
                        href={info.keyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="transition-colors hover:text-ink"
                      >
                        Open {info.name} console ↗
                      </a>
                    )}
                  </div>
                  <Input
                    autoFocus
                    className="font-mono"
                    type="password"
                    value={key}
                    disabled={locked}
                    placeholder={
                      provider === 'anthropic'
                        ? 'sk-ant-…'
                        : provider === 'openrouter'
                          ? 'sk-or-…'
                          : provider === 'google'
                            ? 'AIza…'
                            : provider === 'local'
                              ? 'optional'
                              : 'sk-…'
                    }
                    onChange={e => {
                      resetConnection();
                      setKey(e.target.value);
                    }}
                    onKeyDown={e => {
                      if (
                        e.key === 'Enter' &&
                        !connected &&
                        (key.trim() || provider === 'local')
                      )
                        void connect();
                    }}
                  />
                  {error && (
                    <Alert variant="destructive" className="mt-3">
                      <CircleAlertIcon />
                      <AlertDescription>{error}</AlertDescription>
                    </Alert>
                  )}
                  <p className="mt-2 min-h-5 type-caption">
                    {error ? null : connectedModel ? (
                      <span className="text-success-ink">
                        Connected · new threads use {connectedModel}
                      </span>
                    ) : busy ? (
                      <span className="flex items-center gap-1.5 text-muted-ink">
                        <Loader2Icon className="size-3 animate-spin" />
                        Checking key…
                      </span>
                    ) : null}
                  </p>
                  <Footer>
                    {connected ? (
                      <Button
                        size="lg"
                        className={PRIMARY_ACTION}
                        disabled={busy}
                        onClick={() =>
                          needsModel
                            ? setCurrent('model')
                            : void run(afterModel)
                        }
                      >
                        Continue <ArrowRightIcon />
                      </Button>
                    ) : (
                      <>
                        {/* After a failed connect, setup can go on without a provider; Settings adds one later. */}
                        {error && (
                          <Button
                            size="lg"
                            className={TEXT_ACTION}
                            onClick={() => void run(afterModel)}
                          >
                            Skip
                          </Button>
                        )}
                        <Button
                          size="lg"
                          className={PRIMARY_ACTION}
                          disabled={
                            busy ||
                            (!key.trim() && provider !== 'local') ||
                            (provider === 'local' && !baseURL.trim())
                          }
                          onClick={() => void connect()}
                        >
                          {busy && <Loader2Icon className="animate-spin" />}{' '}
                          {error ? 'Try again' : 'Connect'}
                        </Button>
                      </>
                    )}
                  </Footer>
                </>
              )}
            </>
          )}

          {current === 'model' && (
            <ModelStep
              provider={provider}
              catalog={catalog}
              modelId={modelId}
              setModelId={setModelId}
              busy={busy}
              error={error}
              onBack={() => setCurrent('connect')}
              onNext={() => void chooseModel()}
            />
          )}

          {current === 'import' && scan && (
            <ImportStep
              scan={scan}
              onFinish={finish}
              onBack={() => setCurrent(needsModel ? 'model' : 'connect')}
            />
          )}
        </div>
      </main>
      <FeatureSlides />
    </div>
  );
}

/** OpenRouter picks from its catalog, newest first; a local server's model is typed in, as it names it. */
function ModelStep(props: {
  provider: ProviderId;
  catalog: CatalogModelSummary[];
  modelId: string;
  setModelId: (id: string) => void;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();

    return [...props.catalog]
      .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate))
      .filter(
        m =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [props.catalog, query]);

  return (
    <>
      <BackLink onClick={props.onBack} />
      <h1 className="type-h2 text-ink">Pick your default model</h1>
      <p className="mt-2 type-body text-muted-ink">
        New threads start with it. Switch per thread anytime.
      </p>
      {props.provider === 'local' ? (
        <>
          <FieldLabel>Model name, as your server calls it</FieldLabel>
          <Input
            autoFocus
            className="h-10 font-mono"
            placeholder="qwen3-coder:30b"
            value={props.modelId}
            onChange={e => props.setModelId(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && props.onNext()}
          />
        </>
      ) : (
        <>
          <Input
            autoFocus
            className="mt-6 h-10"
            placeholder="Search models…"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <div className="mt-3 flex flex-col gap-2">
            {shown.map(m => (
              <Choice
                key={m.id}
                active={m.id === props.modelId}
                onClick={() => props.setModelId(m.id)}
              >
                <span
                  className={cn(
                    'flex size-4 items-center justify-center rounded-full border',
                    m.id === props.modelId ? 'border-ink' : 'border-hairline',
                  )}
                >
                  {m.id === props.modelId && (
                    <span className="size-2 rounded-full bg-ink" />
                  )}
                </span>
                <span className="flex-1 truncate type-body-strong text-ink">
                  {m.name}
                </span>
                <span className="type-caption text-muted-ink">
                  {Math.round(m.contextWindow / 1000)}k context
                </span>
              </Choice>
            ))}
            {shown.length === 0 && (
              <p className="type-caption text-muted-ink">No models match.</p>
            )}
          </div>
        </>
      )}
      {props.error && (
        <p className="mt-3 type-caption text-error-ink">{props.error}</p>
      )}
      <Footer>
        <Button
          size="lg"
          className={PRIMARY_ACTION}
          disabled={props.busy || !props.modelId.trim()}
          onClick={props.onNext}
        >
          {props.busy && <Loader2Icon className="animate-spin" />} Continue{' '}
          <ArrowRightIcon />
        </Button>
      </Footer>
    </>
  );
}

function Choice(props: {
  active: boolean;
  dashed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={cn(
        'flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-all',
        props.dashed && 'border-dashed',
        props.active
          ? 'border-ink bg-surface shadow-sm'
          : 'border-hairline hover:bg-floor-hover',
      )}
    >
      {props.children}
    </button>
  );
}

/** Where the user is in setup: a dot per step, the current one stretched into a pill. */
function Progress({steps, index}: {steps: StepId[]; index: number}) {
  return (
    <ol
      className="flex items-center gap-1.5"
      aria-label={`Step ${index + 1} of ${steps.length}`}
    >
      {steps.map((s, i) => (
        <li
          key={s}
          title={STEP_INFO[s].label}
          aria-current={i === index ? 'step' : undefined}
          className={cn(
            'h-1.5 rounded-full transition-all duration-300 ease-(--ease-out)',
            i === index
              ? 'w-6 bg-cta'
              : i < index
                ? 'w-1.5 bg-ink/60'
                : 'w-1.5 bg-hairline',
          )}
        />
      ))}
    </ol>
  );
}

const FieldLabel = ({children}: {children: ReactNode}) => (
  <div className="mt-5 mb-1.5 type-caption text-muted-ink">{children}</div>
);

/** The step's actions, at the bottom right; going back is the link above the title. */
const Footer = ({children}: {children: ReactNode}) => (
  <div className="mt-auto flex items-center justify-between pt-10 [&>:only-child]:ml-auto">
    {children}
  </div>
);
