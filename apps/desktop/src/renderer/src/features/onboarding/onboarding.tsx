import type { AppSettings, CatalogModelSummary, Workspace } from "@shared/types";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  FolderGit2Icon,
  FolderOpenIcon,
  Loader2Icon,
  LockIcon,
  UserIcon,
  ZapIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Mascot } from "@/components/mascot";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { defaultModel, MAJOR_PROVIDERS } from "./default-model";

type ProviderId = "anthropic" | "openai" | "openrouter" | "local";

const PROVIDERS: { id: ProviderId; name: string; hint: string; mark: string; color: string; keyUrl?: string }[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    hint: "Claude",
    mark: "A",
    color: "#d97757",
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "openai",
    name: "OpenAI",
    hint: "GPT",
    mark: "O",
    color: "#10a37f",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    hint: "Any model, one key",
    mark: "R",
    color: "#6467f2",
    keyUrl: "https://openrouter.ai/keys",
  },
  { id: "local", name: "Local", hint: "Ollama, LM Studio, any endpoint", mark: "L", color: "#555555" },
];

const isMajor = (id: ProviderId) => (MAJOR_PROVIDERS as readonly string[]).includes(id);
/** The window a custom local model gets until the user sets it in Settings. */
const LOCAL_CONTEXT = 32_768;

type StepId = "welcome" | "connect" | "model" | "project";
const STEP_INFO: Record<StepId, { label: string; note: string }> = {
  welcome: { label: "Welcome", note: "What Rokura is" },
  connect: { label: "Connect", note: "A model provider" },
  model: { label: "Model", note: "Your default" },
  project: { label: "Project", note: "Where the agent works" },
};

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/**
 * First-run setup: connect a provider, get a model (picked for the major providers, chosen for the rest), and open a
 * project, which can be a Personal folder Rokura makes. Writes through the same calls as Settings, so leaving halfway
 * keeps what was set up.
 */
export function Onboarding({
  settings,
  workspace,
  onSettings,
  onDone,
}: {
  settings: AppSettings;
  workspace: Workspace;
  onSettings: (s: AppSettings) => void;
  onDone: () => void;
}) {
  const [provider, setProvider] = useState<ProviderId>("anthropic");
  const [key, setKey] = useState("");
  const [baseURL, setBaseURL] = useState("http://localhost:11434/v1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [credentialId, setCredentialId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogModelSummary[]>([]);
  const [modelId, setModelId] = useState("");
  const [connectedModel, setConnectedModel] = useState<string | null>(null);
  const [project, setProject] = useState<string>("personal");
  const [hasOpenRouter, setHasOpenRouter] = useState(false);

  useEffect(() => {
    void window.rokura.getProviders().then((ps) => setHasOpenRouter(ps.some((p) => p.id === "openrouter")));
  }, []);

  const needsModel = !isMajor(provider);
  const steps: StepId[] = needsModel ? ["welcome", "connect", "model", "project"] : ["welcome", "connect", "project"];
  const [current, setCurrent] = useState<StepId>("welcome");
  const index = steps.indexOf(current);
  const info = PROVIDERS.find((p) => p.id === provider)!;
  const providers = PROVIDERS.filter((p) => p.id !== "openrouter" || hasOpenRouter);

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
  const enableModel = async (input: Parameters<typeof window.rokura.addModels>[0][number], credential: string) => {
    let s = await window.rokura.addModels([input]);
    const added = s.models.find((m) => m.credentialId === credential && m.modelId === input.modelId);
    if (added) s = await window.rokura.updateSettings({ defaultModelId: added.id });
    onSettings(s);
    return added?.name ?? input.modelId;
  };

  const connect = () =>
    run(async () => {
      const before = new Set(settings.credentials.map((c) => c.id));
      const s =
        provider === "local"
          ? await window.rokura.addCredential({
              name: "Local",
              providerId: "custom",
              adapter: "openai-compatible",
              baseURL: baseURL.trim(),
              // Local servers rarely check the key, but a credential needs one.
              apiKey: key.trim() || "local",
            })
          : await window.rokura.addCredential({ name: info.name, providerId: provider, apiKey: key.trim() });
      onSettings(s);
      const credential = s.credentials.find((c) => !before.has(c.id));
      if (!credential)
        throw new Error("The key was saved, but Rokura couldn't find it again. Check Settings → Models.");
      setCredentialId(credential.id);
      if (provider === "local") {
        setCurrent("model");
        return;
      }
      const models = (await window.rokura.getCatalog()).find((p) => p.id === provider)?.models ?? [];
      const pick = defaultModel(provider, models);
      if (needsModel) {
        setCatalog(models);
        setModelId(pick?.id ?? "");
        setCurrent("model");
        return;
      }
      if (!pick) throw new Error(`No ${info.name} models are available yet. Add one in Settings → Models.`);
      setConnectedModel(
        await enableModel(
          { kind: "catalog", providerId: provider, modelId: pick.id, credentialId: credential.id },
          credential.id,
        ),
      );
    });

  const chooseModel = () =>
    run(async () => {
      if (!credentialId || !modelId.trim()) return;
      await enableModel(
        provider === "local"
          ? {
              kind: "custom",
              name: modelId.trim(),
              modelId: modelId.trim(),
              credentialId,
              contextWindow: LOCAL_CONTEXT,
              reasoning: [],
            }
          : { kind: "catalog", providerId: provider, modelId, credentialId },
        credentialId,
      );
      setCurrent("project");
    });

  const openProject = () =>
    run(async () => {
      if (project === "personal") await window.rokura.createPersonalProject();
      else if (project === "pick") {
        const folders = await window.rokura.pickFolders();
        if (folders.length === 0) return;
        const name = folders[0]!.split(/[\\/]/).filter(Boolean).pop() ?? "Project";
        await window.rokura.createProject({
          name,
          artifacts: folders.map((path) => ({ kind: "folder" as const, path })),
        });
      } else await window.rokura.newThread(project);
      onDone();
    });

  const connected = connectedModel !== null || (credentialId !== null && needsModel);

  return (
    <div className="flex h-full text-body [background:var(--color-surface)]">
      <aside className="relative flex w-72 shrink-0 flex-col border-r border-hairline-soft bg-surface-soft px-6 pt-14 pb-6 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
        <div className="flex items-center gap-2">
          <Mascot size={28} animated={false} />
          <span className="type-body-strong text-ink">Rokura</span>
        </div>
        <ol className="relative mt-10 flex flex-col gap-6">
          <span className="absolute top-3 bottom-3 left-[11px] w-px bg-hairline" />
          {steps.map((s, i) => (
            <li key={s} className="relative flex items-start gap-3">
              <span
                className={cn(
                  "z-10 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ring-4 ring-surface-soft transition-colors",
                  i < index
                    ? "bg-ink text-surface"
                    : i === index
                      ? "bg-cta text-on-cta"
                      : "border border-hairline bg-surface text-muted-ink",
                )}
              >
                {i < index ? <CheckIcon className="size-3.5" /> : i + 1}
              </span>
              <div className="pt-0.5">
                <div className={cn("type-body-strong", i <= index ? "text-ink" : "text-muted-ink")}>
                  {STEP_INFO[s].label}
                </div>
                <div className="type-caption text-muted-ink">{STEP_INFO[s].note}</div>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-auto flex items-start gap-2 rounded-lg bg-surface p-3 type-caption text-muted-ink">
          <LockIcon className="mt-0.5 size-3.5 shrink-0" />
          Keys stay on this computer, encrypted. Nothing is sent to Rokura.
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="h-10 shrink-0 [-webkit-app-region:drag]" />
        <div
          key={current}
          className="mx-auto flex w-full max-w-[560px] flex-1 animate-in flex-col justify-center px-10 pb-10 duration-300 fade-in slide-in-from-bottom-2"
        >
          {current === "welcome" && (
            <>
              <Mascot size={72} />
              <h1 className="mt-5 type-h1 text-ink">Welcome to Rokura</h1>
              <p className="mt-2 type-body text-muted-ink">
                A coding agent that works in your folders and repositories. Connect a model and you're chatting in under
                a minute.
              </p>
              <Footer>
                <button type="button" className="type-caption text-muted-ink hover:text-ink" onClick={onDone}>
                  Skip setup for now
                </button>
                <Button size="lg" onClick={() => setCurrent("connect")}>
                  Get started <ArrowRightIcon />
                </Button>
              </Footer>
            </>
          )}

          {current === "connect" && (
            <>
              <Eyebrow>Step 2 of {steps.length}</Eyebrow>
              <h1 className="type-h2 text-ink">Connect a model provider</h1>
              <p className="mt-2 type-body text-muted-ink">You can add more later in Settings → Models.</p>
              <div className="mt-6 grid grid-cols-2 gap-2">
                {providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={busy || connected}
                    onClick={() => {
                      setProvider(p.id);
                      setKey("");
                      setError(null);
                    }}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border p-3 text-left transition-all disabled:cursor-default",
                      p.id === provider ? "border-ink bg-surface shadow-sm" : "border-hairline hover:bg-floor-hover",
                    )}
                  >
                    <Mark color={p.color}>{p.mark}</Mark>
                    <div>
                      <div className="type-body-strong text-ink">{p.name}</div>
                      <div className="type-caption text-muted-ink">{p.hint}</div>
                    </div>
                  </button>
                ))}
              </div>
              {provider === "local" && (
                <>
                  <FieldLabel>Endpoint URL (OpenAI-compatible)</FieldLabel>
                  <Input
                    className="h-10 font-mono"
                    value={baseURL}
                    disabled={busy || connected}
                    onChange={(e) => setBaseURL(e.target.value)}
                  />
                </>
              )}
              <FieldLabel>{provider === "local" ? "API key (optional)" : `${info.name} API key`}</FieldLabel>
              <Input
                autoFocus
                className="h-10 font-mono"
                type="password"
                value={key}
                disabled={busy || connected}
                placeholder={provider === "anthropic" ? "sk-ant-…" : provider === "openrouter" ? "sk-or-…" : "sk-…"}
                onChange={(e) => {
                  setKey(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !connected && (key.trim() || provider === "local")) void connect();
                }}
              />
              <p className="mt-2 min-h-4 type-caption">
                {error ? (
                  <span className="text-error-ink">{error}</span>
                ) : connectedModel ? (
                  <span className="text-success-ink">Connected · new threads use {connectedModel}</span>
                ) : info.keyUrl ? (
                  <span className="text-muted-ink">
                    No key?{" "}
                    <a href={info.keyUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                      Get one from {info.name} ↗
                    </a>
                  </span>
                ) : null}
              </p>
              <Footer>
                <BackButton onClick={() => setCurrent("welcome")} />
                {connected ? (
                  <Button size="lg" onClick={() => setCurrent(needsModel ? "model" : "project")}>
                    Continue <ArrowRightIcon />
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    disabled={
                      busy || (!key.trim() && provider !== "local") || (provider === "local" && !baseURL.trim())
                    }
                    onClick={() => void connect()}
                  >
                    {busy && <Loader2Icon className="animate-spin" />} Connect
                  </Button>
                )}
              </Footer>
            </>
          )}

          {current === "model" && (
            <ModelStep
              provider={provider}
              steps={steps.length}
              catalog={catalog}
              modelId={modelId}
              setModelId={setModelId}
              busy={busy}
              error={error}
              onBack={() => setCurrent("connect")}
              onNext={() => void chooseModel()}
            />
          )}

          {current === "project" && (
            <>
              <Eyebrow>
                Step {steps.length} of {steps.length}
              </Eyebrow>
              <h1 className="type-h2 text-ink">Open your first project</h1>
              <p className="mt-2 type-body text-muted-ink">A folder or repository the agent can read and change.</p>
              <div className="mt-6 flex flex-col gap-2">
                <Choice active={project === "personal"} onClick={() => setProject("personal")}>
                  <span className="flex size-8 items-center justify-center rounded-lg bg-ink text-surface">
                    <UserIcon className="size-4" />
                  </span>
                  <div className="flex-1">
                    <div className="type-body-strong text-ink">Personal</div>
                    <div className="type-caption text-muted-ink">
                      We'll create ~/Rokura/Personal for you. Fastest way to start.
                    </div>
                  </div>
                  <span className="flex items-center gap-1 rounded-full bg-cta px-2 py-0.5 type-caption text-on-cta">
                    <ZapIcon className="size-3" /> Quick
                  </span>
                </Choice>
                <div className="mt-2 mb-1 type-eyebrow text-muted-ink">Or open an existing folder</div>
                {workspace.projects.map((p) => (
                  <Choice key={p.id} active={project === p.id} onClick={() => setProject(p.id)}>
                    <FolderGit2Icon className="size-5 text-muted-ink" />
                    <div className="min-w-0 flex-1">
                      <div className="type-body-strong text-ink">{p.name}</div>
                      <div className="truncate type-caption text-muted-ink">
                        {p.artifacts.map((a) => a.path).join(", ")}
                      </div>
                    </div>
                  </Choice>
                ))}
                <Choice active={project === "pick"} dashed onClick={() => setProject("pick")}>
                  <FolderOpenIcon className="size-5 text-muted-ink" />
                  <span className="type-body text-ink">Choose a folder…</span>
                </Choice>
              </div>
              {error && <p className="mt-3 type-caption text-error-ink">{error}</p>}
              <Footer>
                <BackButton onClick={() => setCurrent(needsModel ? "model" : "connect")} />
                <div className="flex items-center gap-3">
                  <button type="button" className="type-caption text-muted-ink hover:text-ink" onClick={onDone}>
                    Skip
                  </button>
                  <Button size="lg" disabled={busy} onClick={() => void openProject()}>
                    {busy && <Loader2Icon className="animate-spin" />}
                    {project === "pick" ? "Choose and finish" : "Finish"} <ArrowRightIcon />
                  </Button>
                </div>
              </Footer>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

/** OpenRouter picks from its catalog, newest first; a local server's model is typed in, as it names it. */
function ModelStep(props: {
  provider: ProviderId;
  steps: number;
  catalog: CatalogModelSummary[];
  modelId: string;
  setModelId: (id: string) => void;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...props.catalog]
      .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate))
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
      .slice(0, 8);
  }, [props.catalog, query]);

  return (
    <>
      <Eyebrow>Step 3 of {props.steps}</Eyebrow>
      <h1 className="type-h2 text-ink">Pick your default model</h1>
      <p className="mt-2 type-body text-muted-ink">New threads start with it. Switch per thread anytime.</p>
      {props.provider === "local" ? (
        <>
          <FieldLabel>Model name, as your server calls it</FieldLabel>
          <Input
            autoFocus
            className="h-10 font-mono"
            placeholder="qwen3-coder:30b"
            value={props.modelId}
            onChange={(e) => props.setModelId(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && props.onNext()}
          />
        </>
      ) : (
        <>
          <Input
            autoFocus
            className="mt-6 h-10"
            placeholder="Search models…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="mt-3 flex flex-col gap-2">
            {shown.map((m) => (
              <Choice key={m.id} active={m.id === props.modelId} onClick={() => props.setModelId(m.id)}>
                <span
                  className={cn(
                    "flex size-4 items-center justify-center rounded-full border",
                    m.id === props.modelId ? "border-ink" : "border-hairline",
                  )}
                >
                  {m.id === props.modelId && <span className="size-2 rounded-full bg-ink" />}
                </span>
                <span className="flex-1 truncate type-body-strong text-ink">{m.name}</span>
                <span className="type-caption text-muted-ink">{Math.round(m.contextWindow / 1000)}k context</span>
              </Choice>
            ))}
            {shown.length === 0 && <p className="type-caption text-muted-ink">No models match.</p>}
          </div>
        </>
      )}
      {props.error && <p className="mt-3 type-caption text-error-ink">{props.error}</p>}
      <Footer>
        <BackButton onClick={props.onBack} />
        <Button size="lg" disabled={props.busy || !props.modelId.trim()} onClick={props.onNext}>
          {props.busy && <Loader2Icon className="animate-spin" />} Continue <ArrowRightIcon />
        </Button>
      </Footer>
    </>
  );
}

function Choice(props: { active: boolean; dashed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={cn(
        "flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-all",
        props.dashed && "border-dashed",
        props.active ? "border-ink bg-surface shadow-sm" : "border-hairline hover:bg-floor-hover",
      )}
    >
      {props.children}
    </button>
  );
}

const Mark = ({ color, children }: { color: string; children: ReactNode }) => (
  <span
    className="flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-semibold text-white"
    style={{ background: color }}
  >
    {children}
  </span>
);
const Eyebrow = ({ children }: { children: ReactNode }) => (
  <div className="mb-2 type-eyebrow text-muted-ink">{children}</div>
);
const FieldLabel = ({ children }: { children: ReactNode }) => (
  <div className="mt-5 mb-1.5 type-caption text-muted-ink">{children}</div>
);
const Footer = ({ children }: { children: ReactNode }) => (
  <div className="mt-10 flex items-center justify-between">{children}</div>
);
const BackButton = ({ onClick }: { onClick: () => void }) => (
  <Button variant="ghost" onClick={onClick}>
    <ArrowLeftIcon /> Back
  </Button>
);
