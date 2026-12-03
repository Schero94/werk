import type {
  McpCatalogEntry,
  McpServerStatus,
  McpView,
} from '@n8n-loop/protocol';
import {
  CheckIcon,
  ExternalLinkIcon,
  Loader2Icon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import {useMemo, useState} from 'react';

import {saveSecrets} from '@/features/mcp/secrets';
import {ServerTile} from '@/features/mcp/server-row';
import type {SignInFile} from '@/features/mcp/sign-in-clients';
import {SignInFileField} from '@/features/mcp/sign-in-file';
import {useMcpCatalog} from '@/features/mcp/use-mcp-catalog';
import {local} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {cn} from '@/lib/utils';

/** Popular apps surfaced first when the user hasn't typed a search query. */
const FEATURED_ORDER = [
  'linear',
  'notion',
  'slack',
  'gmail',
  'google-calendar',
  'todoist',
  'github',
  'google-drive',
  'google-docs',
  'google-sheets',
  'n8n',
  'atlassian',
  'figma',
  'sentry',
  'posthog',
  'stripe',
  'supabase',
  'neon',
  'cloudflare',
  'langsmith',
  'miro',
  'context7',
  'deepwiki',
  'playwright',
  'chrome-devtools',
];

export function ToolsStep({
  entries,
  view,
  onSaveServer,
  onSignInServer,
  onImportSignInFile,
  isLastStep,
  busy,
  onContinue,
}: {
  entries: readonly McpCatalogEntry[];
  view: McpView | null;
  onSaveServer: (entry: McpCatalogEntry) => Promise<void>;
  onSignInServer: (name: string) => Promise<void>;
  onImportSignInFile: (file: string) => Promise<void>;
  isLastStep: boolean;
  busy: boolean;
  onContinue: () => void;
}) {
  const [query, setQuery] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const importedClients = useMemo(
    () => new Set(view?.clients ?? []),
    [view?.clients],
  );

  const savedSecrets = useMemo(
    () => new Set(view?.secrets ?? []),
    [view?.secrets],
  );

  const serverByName = useMemo(() => {
    const map = new Map<string, McpServerStatus>();
    for (const s of view?.servers ?? []) map.set(s.name, s);

    return map;
  }, [view?.servers]);

  const trimmedQuery = query.trim();
  const allowCommand = Boolean(local());
  const searchCatalog = useMcpCatalog(
    {query: trimmedQuery},
    Boolean(trimmedQuery),
  );

  // All curated servers (including Slack, Google Workspace, and local desktop MCPs like Playwright).
  const available = useMemo(() => {
    const rank = (id: string) => {
      const idx = FEATURED_ORDER.indexOf(id);

      return idx === -1 ? FEATURED_ORDER.length : idx;
    };

    return entries
      .filter(
        e => e.source === 'curated' && (allowCommand || !e.config.command),
      )
      .sort((a, b) => rank(a.id) - rank(b.id));
  }, [entries, allowCommand]);

  const curatedShown = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return available;

    return available.filter(
      e =>
        e.name.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q),
    );
  }, [available, trimmedQuery]);

  const registryShown = useMemo(() => {
    if (!trimmedQuery) return [];
    const curatedIds = new Set(curatedShown.map(e => e.id));

    return (searchCatalog?.entries ?? []).filter(
      e =>
        e.source === 'registry' &&
        !curatedIds.has(e.id) &&
        (allowCommand || !e.config.command),
    );
  }, [trimmedQuery, searchCatalog?.entries, curatedShown, allowCommand]);

  const totalShown = curatedShown.length + registryShown.length;
  const searchingRegistry =
    Boolean(trimmedQuery) && searchCatalog?.registry === 'searching';

  const connectedCount = useMemo(
    () =>
      (view?.servers ?? []).filter(
        s => s.state === 'connected' || s.state === 'starting',
      ).length,
    [view?.servers],
  );

  const connectEntry = async (
    entry: McpCatalogEntry,
    {skipClientCheck = false}: {skipClientCheck?: boolean} = {},
  ) => {
    setError(null);
    const missingClient =
      !skipClientCheck &&
      Boolean(entry.client && !importedClients.has(entry.client));

    const missingSecrets = entry.secrets.filter(s => !savedSecrets.has(s.name));

    if (
      missingClient ||
      (missingSecrets.length > 0 && expandedId !== entry.id)
    ) {
      setExpandedId(entry.id);
      setSecretValues({});

      return;
    }

    setPendingId(entry.id);

    try {
      if (missingSecrets.length > 0) {
        await saveSecrets(missingSecrets, secretValues);
      }

      await onSaveServer(entry);
      setExpandedId(null);
      setSecretValues({});

      if (entry.auth === 'oauth') {
        await onSignInServer(entry.server).catch(() => {});
      }
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setPendingId(null);
    }
  };

  const makeSignInFile = (entry: McpCatalogEntry): SignInFile => ({
    imported: view?.clients ?? [],
    import: async (raw: string) => {
      await onImportSignInFile(raw);
      // Once imported, if no extra secrets are needed, proceed directly to sign-in.
      const missingSecrets = entry.secrets.filter(
        s => !savedSecrets.has(s.name),
      );

      if (missingSecrets.length === 0) {
        void connectEntry(entry, {skipClientCheck: true});
      }
    },
  });

  const renderEntry = (entry: McpCatalogEntry) => {
    const status = serverByName.get(entry.server);
    const isPending =
      pendingId === entry.id ||
      status?.state === 'starting' ||
      status?.state === 'authorizing';

    const isConnected = status?.state === 'connected';
    const needsAuth = status?.state === 'needs-auth';
    const isExpanded = expandedId === entry.id;
    const missingClient = Boolean(
      entry.client && !importedClients.has(entry.client),
    );

    const missingSecrets = entry.secrets.filter(s => !savedSecrets.has(s.name));
    const secretsReady = missingSecrets.every(s =>
      secretValues[s.name]?.trim(),
    );

    return (
      <div
        key={entry.id}
        className="rounded-lg px-2.5 py-2 transition-colors hover:bg-floor-hover/60"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <ServerTile server={entry} className="size-7 shrink-0" />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-ink">
                {entry.name}
              </div>
              <div className="truncate text-[12px] text-muted-soft">
                {entry.description}
              </div>
            </div>
          </div>

          {isConnected ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-success-ink">
              <CheckIcon className="size-3.5" />
              Connected
            </span>
          ) : isPending ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-muted-soft">
              <Loader2Icon className="size-3 animate-spin" />
              {status?.state === 'authorizing' ? 'Signing in…' : 'Connecting…'}
            </span>
          ) : needsAuth ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onSignInServer(entry.server)}
              className="shrink-0 rounded-md border border-hairline bg-surface px-2.5 py-1 text-[12px] font-medium text-ink transition-colors hover:bg-floor-hover disabled:opacity-50"
            >
              Sign in
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || Boolean(pendingId)}
              onClick={() => {
                if (isExpanded) {
                  setExpandedId(null);
                } else {
                  void connectEntry(entry);
                }
              }}
              className={cn(
                'shrink-0 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors disabled:opacity-50',
                isExpanded
                  ? 'border-transparent text-muted-soft hover:text-ink'
                  : 'border-hairline bg-surface text-ink hover:bg-floor-hover',
              )}
            >
              {isExpanded ? 'Cancel' : 'Connect'}
            </button>
          )}
        </div>

        {isExpanded && missingClient && entry.client && (
          <div className="mt-2.5 rounded-lg border border-hairline-soft bg-surface-card/60 p-3 sm:ml-10">
            <SignInFileField
              client={entry.client}
              file={makeSignInFile(entry)}
              disabled={Boolean(pendingId)}
            />
          </div>
        )}

        {isExpanded && !missingClient && missingSecrets.length > 0 && (
          <form
            onSubmit={e => {
              e.preventDefault();
              if (secretsReady) void connectEntry(entry);
            }}
            className="mt-2.5 space-y-2.5 rounded-lg border border-hairline-soft bg-surface-card/60 p-3 sm:ml-10"
          >
            {missingSecrets.map(secret => (
              <div key={secret.name}>
                <div className="flex items-center justify-between text-[11px]">
                  <label
                    htmlFor={`onboarding-secret-${secret.name}`}
                    className="font-medium text-muted-ink"
                  >
                    {secret.label || secret.name}
                  </label>
                  {secret.help && (
                    <a
                      href={secret.help}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 text-muted-soft hover:text-ink"
                    >
                      Get token
                      <ExternalLinkIcon className="size-2.5" />
                    </a>
                  )}
                </div>
                <input
                  id={`onboarding-secret-${secret.name}`}
                  autoFocus
                  type="password"
                  value={secretValues[secret.name] ?? ''}
                  onChange={e =>
                    setSecretValues(prev => ({
                      ...prev,
                      [secret.name]: e.target.value,
                    }))
                  }
                  placeholder="Paste token…"
                  className="mt-1 h-8 w-full rounded-md border border-hairline bg-surface px-2.5 font-mono text-[12px] text-ink placeholder:text-muted-soft focus:border-ink focus:outline-none"
                />
              </div>
            ))}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!secretsReady || Boolean(pendingId)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-ink px-3 text-[12px] font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                Save & connect
              </button>
            </div>
          </form>
        )}
      </div>
    );
  };

  return (
    <div
      key="tools"
      className="flex w-full max-w-[480px] flex-col animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div className="text-center">
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink">
          Connect your apps
        </h1>
        <p className="mt-1.5 text-[14px] text-muted-soft">
          Let Loop search, read and act across your tools. Add more anytime.
        </p>
      </div>

      <div className="mt-6 overflow-hidden rounded-xl border border-hairline bg-surface shadow-[0_8px_28px_rgba(0,0,0,0.12),0_1px_2px_rgba(0,0,0,0.06)]">
        <div className="flex items-center gap-2.5 border-b border-hairline-soft px-3.5 py-2.5">
          <SearchIcon className="size-3.5 shrink-0 text-muted-soft" />
          <input
            type="text"
            value={query}
            spellCheck={false}
            aria-label="Search apps"
            placeholder="Search Slack, Gmail, Linear, or the MCP registry…"
            onChange={e => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-muted-soft focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="flex size-5 items-center justify-center rounded text-muted-soft transition-colors hover:bg-floor-hover hover:text-ink"
            >
              <XIcon className="size-3" />
            </button>
          )}
        </div>

        <div className="max-h-[380px] overflow-y-auto p-1.5">
          {curatedShown.map(renderEntry)}
          {registryShown.length > 0 && (
            <>
              <div
                className={cn(
                  'px-2.5 pb-1 text-[11px] font-medium text-muted-soft',
                  curatedShown.length > 0
                    ? 'mt-1.5 border-t border-hairline-soft pt-2.5'
                    : 'pt-1.5',
                )}
              >
                From the public MCP registry
              </div>
              {registryShown.map(renderEntry)}
            </>
          )}
          {searchingRegistry && (
            <div className="flex items-center justify-center gap-1.5 py-3 text-[12px] text-muted-soft">
              <Loader2Icon className="size-3 animate-spin" />
              Searching the MCP registry…
            </div>
          )}
          {totalShown === 0 && !searchingRegistry && (
            <p className="py-8 text-center text-[13px] text-muted-soft">
              No apps match “{trimmedQuery}”.
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-hairline-soft bg-surface-card/60 px-3.5 py-2 text-[11px] text-muted-soft">
          <span className="min-w-0 truncate">
            {connectedCount > 0
              ? `${connectedCount} connected`
              : 'Scroll to browse or search the MCP registry'}
          </span>
          <span className="shrink-0 tabular-nums">
            {totalShown} {totalShown === 1 ? 'app' : 'apps'}
          </span>
        </div>
      </div>

      {error && (
        <p className="mt-3 text-center text-[12px] text-error-ink">{error}</p>
      )}

      <div className="mt-8 flex flex-col items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={onContinue}
          className="inline-flex h-10 w-[240px] items-center justify-center gap-2 rounded-lg bg-ink text-[14px] font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {busy && <Loader2Icon className="size-4 animate-spin" />}
          {isLastStep
            ? connectedCount > 0
              ? 'Open Loop'
              : 'Continue to Loop'
            : 'Continue'}
        </button>
        {connectedCount === 0 && !isLastStep && (
          <button
            type="button"
            disabled={busy}
            onClick={onContinue}
            className="text-[13px] text-muted-soft transition-colors hover:text-ink disabled:opacity-50"
          >
            Skip for now
          </button>
        )}
      </div>
    </div>
  );
}
