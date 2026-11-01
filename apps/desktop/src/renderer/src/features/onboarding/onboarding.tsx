import type {AppSettings, CatalogModelSummary} from '@shared/types';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  Loader2Icon,
  PlugIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useState} from 'react';
import {siAnthropic, siOpenrouter} from 'simple-icons';

import {Logo} from '@/components/logo';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {cn} from '@/lib/utils';

import {defaultModel, MAJOR_PROVIDERS} from './default-model';
import {FeatureSlides} from './feature-slides';

type ProviderId = 'anthropic' | 'openai' | 'openrouter' | 'local';

/** simple-icons dropped OpenAI's mark, so it's inlined here (24×24 viewBox, like simple-icons). */
const OPENAI_PATH =
  'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z';

const brand = (path: string) => (
  <svg
    viewBox="0 0 24 24"
    className="size-[18px]"
    fill="currentColor"
    aria-hidden
  >
    <path d={path} />
  </svg>
);

const PROVIDERS: {
  id: ProviderId;
  name: string;
  hint: string;
  logo: ReactNode;
  color: string;
  keyUrl?: string;
}[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    hint: 'Claude Opus, Sonnet, Haiku',
    logo: brand(siAnthropic.path),
    color: '#d97757',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    hint: 'GPT-6 family',
    logo: brand(OPENAI_PATH),
    color: '#000000',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    hint: 'Hundreds of models, one key',
    logo: brand(siOpenrouter.path),
    color: '#6467f2',
    keyUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'local',
    name: 'Custom',
    hint: 'OpenAI-compatible API: Ollama, LM Studio, vLLM…',
    logo: <PlugIcon className="size-[18px]" />,
    color: '#555555',
  },
];

const isMajor = (id: ProviderId) =>
  (MAJOR_PROVIDERS as readonly string[]).includes(id);

/** The window a custom local model gets until the user sets it in Settings. */
const LOCAL_CONTEXT = 32_768;

type StepId = 'welcome' | 'connect' | 'model';
const STEP_INFO: Record<StepId, {label: string; note: string}> = {
  welcome: {label: 'Welcome', note: 'What Roku is'},
  connect: {label: 'Connect', note: 'A model provider'},
  model: {label: 'Model', note: 'Your default'},
};

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

/**
 * First-run setup: connect a provider and get a model (picked for the major providers, chosen for the rest), then open
 * the Personal workspace (made if it doesn't exist) and land on Home. Writes through the same calls as Settings, so
 * leaving halfway keeps what was set up.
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
  const [hasOpenRouter, setHasOpenRouter] = useState(false);

  useEffect(() => {
    void window.rokura
      .getProviders()
      .then(ps => setHasOpenRouter(ps.some(p => p.id === 'openrouter')));
  }, []);

  const needsModel = !isMajor(provider);
  const steps: StepId[] = needsModel
    ? ['welcome', 'connect', 'model']
    : ['welcome', 'connect'];

  const [current, setCurrent] = useState<StepId>(initialStep);
  const index = steps.indexOf(current);
  const info = PROVIDERS.find(p => p.id === provider)!;
  const providers = PROVIDERS.filter(
    p => p.id !== 'openrouter' || hasOpenRouter,
  );

  /** Opens the Personal workspace (making it when missing) and hands over to Home. */
  const finish = async () => {
    await window.rokura.createPersonalProject();
    onDone();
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
    input: Parameters<typeof window.rokura.addModels>[0][number],
    credential: string,
  ) => {
    let s = await window.rokura.addModels([input]);
    const added = s.models.find(
      m => m.credentialId === credential && m.modelId === input.modelId,
    );

    if (added)
      s = await window.rokura.updateSettings({defaultModelId: added.id});
    onSettings(s);

    return added?.name ?? input.modelId;
  };

  const connect = () =>
    run(async () => {
      const before = new Set(settings.credentials.map(c => c.id));
      const s =
        provider === 'local'
          ? await window.rokura.addCredential({
              name: 'Custom',
              providerId: 'custom',
              adapter: 'openai-compatible',
              baseURL: baseURL.trim(),
              // Local servers rarely check the key, but a credential needs one.
              apiKey: key.trim() || 'local',
            })
          : await window.rokura.addCredential({
              name: info.name,
              providerId: provider,
              apiKey: key.trim(),
            });

      onSettings(s);
      const credential = s.credentials.find(c => !before.has(c.id));
      if (!credential)
        throw new Error(
          "The key was saved, but Roku couldn't find it again. Check Settings → Models.",
        );
      setCredentialId(credential.id);

      if (provider === 'local') {
        setCurrent('model');

        return;
      }

      const models =
        (await window.rokura.getCatalog()).find(p => p.id === provider)
          ?.models ?? [];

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
      await finish();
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

      await finish();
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
    void window.rokura
      .removeCredential(stale)
      .then(onSettings)
      .catch(() => {});
  };

  return (
    <div className="flex h-full text-body [background:var(--color-surface)]">
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
        <div className="flex h-14 shrink-0 items-end justify-center [-webkit-app-region:drag]">
          <Progress steps={steps} index={index} />
        </div>
        <div
          key={current}
          className="mx-auto flex w-full max-w-[560px] flex-1 animate-in flex-col px-10 pt-[12vh] pb-10 duration-200 fade-in"
        >
          {current === 'welcome' && (
            <>
              <Logo size={80} animated />
              <h1 className="mt-5 type-h1 text-ink">Hi there, I'm Roku</h1>
              <p className="mt-2 type-body text-muted-ink">
                I'll help you with your everyday work. Hand your tasks over to
                me and I'll get them done.
              </p>
              <Footer>
                <button
                  type="button"
                  className="type-caption text-muted-ink hover:text-ink"
                  onClick={onDone}
                >
                  Skip setup for now
                </button>
                <Button size="lg" onClick={() => setCurrent('connect')}>
                  Get started <ArrowRightIcon />
                </Button>
              </Footer>
            </>
          )}

          {current === 'connect' && (
            <>
              <h1 className="type-h2 text-ink">Connect a model provider</h1>
              <p className="mt-2 type-body text-muted-ink">
                Pick one to start. You can add others later.
              </p>
              <div className="mt-6 flex rounded-lg border border-hairline p-1">
                {providers.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      if (p.id === provider) return;
                      resetConnection();
                      setProvider(p.id);
                      setKey('');
                    }}
                    className={cn(
                      'flex min-w-0 flex-1 items-center justify-center gap-2 rounded-md py-2 type-body transition-all disabled:cursor-default',
                      p.id === provider
                        ? 'bg-surface text-ink shadow-sm ring-1 ring-hairline'
                        : 'text-muted-ink hover:text-ink disabled:opacity-50',
                    )}
                  >
                    <span
                      className="flex size-5 shrink-0 items-center justify-center rounded text-white [&_svg]:size-3"
                      style={{background: p.color}}
                    >
                      {p.logo}
                    </span>
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </div>
              {provider === 'local' && (
                <>
                  <FieldLabel>Base URL (any OpenAI-compatible API)</FieldLabel>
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
                    className="underline underline-offset-2"
                  >
                    Open {info.name} console ↗
                  </a>
                )}
              </div>
              <Input
                autoFocus
                className="h-11 font-mono"
                type="password"
                value={key}
                disabled={locked}
                placeholder={
                  provider === 'anthropic'
                    ? 'sk-ant-…'
                    : provider === 'openrouter'
                      ? 'sk-or-…'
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
              <p className="mt-2 min-h-5 type-caption">
                {error ? (
                  <span className="text-error-ink">{error}</span>
                ) : connectedModel ? (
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
                <BackButton onClick={() => setCurrent('welcome')} />
                {connected ? (
                  <Button
                    size="lg"
                    disabled={busy}
                    onClick={() =>
                      needsModel ? setCurrent('model') : void run(finish)
                    }
                  >
                    Continue <ArrowRightIcon />
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    disabled={
                      busy ||
                      (!key.trim() && provider !== 'local') ||
                      (provider === 'local' && !baseURL.trim())
                    }
                    onClick={() => void connect()}
                  >
                    {busy && <Loader2Icon className="animate-spin" />} Connect
                  </Button>
                )}
              </Footer>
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
        <BackButton onClick={props.onBack} />
        <Button
          size="lg"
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

const Footer = ({children}: {children: ReactNode}) => (
  <div className="mt-auto flex items-center justify-between pt-10">
    {children}
  </div>
);

const BackButton = ({onClick}: {onClick: () => void}) => (
  <Button variant="ghost" size="lg" onClick={onClick}>
    <ArrowLeftIcon /> Back
  </Button>
);
