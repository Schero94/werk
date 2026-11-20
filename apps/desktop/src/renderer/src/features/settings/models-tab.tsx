import type {
  AddModelInput,
  CredentialInput,
  CredentialUpdate,
  ModelUpdate,
} from '@n8n-loop/protocol/host-api/inputs';
import type {
  AppSettings,
  CredentialSummary,
  ProviderSummary,
} from '@n8n-loop/protocol/host-api/types';
import {CircleAlertIcon, RefreshCwIcon, SearchIcon} from 'lucide-react';
import {useEffect, useState} from 'react';

import {PlusIcon} from '@/components/icons';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

import {AddCredentialDialog} from './add-credential-dialog';
import type {Save} from './agent-tab';
import {CredentialStatusDot} from './credential-status';
import {ModelControls} from './model-controls';
import {ProviderCard} from './provider-card';
import {ProviderPage} from './provider-page';
import {quietOthers, RECOMMENDED_PROVIDER} from './recommended-provider';
import {TaskModels} from './task-models';

export interface CredentialActions {
  add: (input: CredentialInput) => Promise<void>;
  update: (id: string, update: CredentialUpdate) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Re-runs the connection check; the result comes back as the credential's status. */
  test: (id: string) => Promise<void>;
}

export interface ModelActions {
  add: (inputs: AddModelInput[]) => Promise<void>;
  update: (id: string, update: ModelUpdate) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export type Run = (action: () => Promise<unknown>) => Promise<void>;

const CUSTOM = 'custom';

/** Models settings: connected providers, the providers you can connect, and the models background jobs use. */
export function ModelsTab({
  settings,
  blurb,
  open,
  onOpen: setOpen,
  onModels,
  onCredentials,
  onSave,
}: {
  settings: AppSettings;
  blurb: string;
  /** The provider page being shown, by credential id; kept by the app so a refresh stays on it. */
  open: string | null;
  onOpen: (id: string | null) => void;
  onModels: ModelActions;
  onCredentials: CredentialActions;
  onSave: Save;
}) {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    host
      .getProviders()
      .then(list => {
        if (!cancelled) setProviders(list);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  const refreshCatalog = async () => {
    if (refreshing) return;
    setRefreshing(true);

    try {
      await host.refreshCatalog();
      setProviders(await host.getProviders());
      setError(null);
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setRefreshing(false);
    }
  };

  const run: Run = async action => {
    try {
      await action();
      setError(null);
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  };

  const alert = error && (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );

  const dialog = connecting && (
    <AddCredentialDialog
      providerId={connecting}
      onClose={() => setConnecting(null)}
      onAdd={async input => {
        await onCredentials.add(input);
        setQuery('');
      }}
    />
  );

  const credential = settings.credentials.find(c => c.id === open);

  if (credential) {
    return (
      <>
        <ProviderPage
          credential={credential}
          settings={settings}
          onBack={() => setOpen(null)}
          onModels={onModels}
          onCredentials={onCredentials}
          run={run}
        />
        {alert}
      </>
    );
  }

  const connectedIds = new Set(settings.credentials.map(c => c.providerId));
  const q = query.trim().toLowerCase();
  const available = providers.filter(
    p =>
      !connectedIds.has(p.id) &&
      (!q || `${p.name} ${p.id}`.toLowerCase().includes(q)),
  );

  const unconnected = settings.models.filter(m => !m.credentialId);

  return (
    <>
      <SettingsHeader title="Models" description={blurb}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Refresh model catalog"
                disabled={refreshing}
                onClick={() => void refreshCatalog()}
              />
            }
          >
            <RefreshCwIcon
              size={13}
              className={refreshing ? 'animate-spin' : undefined}
            />
          </TooltipTrigger>
          <TooltipContent>Refresh model catalog</TooltipContent>
        </Tooltip>
      </SettingsHeader>

      <SettingsGroup>
        <SettingsGroupTitle>Connected</SettingsGroupTitle>
        {settings.credentials.length === 0 ? (
          <SettingsCard>
            <SettingsRow
              title="No providers yet"
              description="Connect one below to choose which of its models you can chat with."
            />
          </SettingsCard>
        ) : (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
            {settings.credentials.map(c => (
              <ProviderCard
                key={c.id}
                providerId={c.providerId}
                name={c.name}
                detail={connectedDetail(c, settings)}
                onOpen={() => setOpen(c.id)}
                action={<CredentialStatusDot credential={c} />}
              />
            ))}
          </div>
        )}
      </SettingsGroup>

      {unconnected.length > 0 && (
        <SettingsGroup>
          <SettingsGroupTitle>Models without a provider</SettingsGroupTitle>
          <SettingsGroupHint>
            These use a key from your environment, or none yet. Pick a
            credential to connect them.
          </SettingsGroupHint>
          <SettingsCard>
            {unconnected.map(m => (
              <SettingsRow
                key={m.id}
                title={m.name}
                description={m.providerName}
              >
                <ModelControls
                  model={m}
                  credentials={settings.credentials}
                  showCredential
                  actions={onModels}
                  run={run}
                />
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsGroup>
      )}

      <TaskModels
        settings={settings}
        onSave={update => run(() => onSave(update))}
      />

      {alert}

      <SettingsGroup>
        <SettingsGroupHead className="items-end">
          <div className="flex flex-1 flex-col gap-0.5">
            <SettingsGroupTitle>Connect a provider</SettingsGroupTitle>
            <SettingsGroupHint>
              {providers.length} providers from models.dev, or any
              OpenAI-compatible endpoint.
            </SettingsGroupHint>
          </div>
          <div className="relative w-48">
            <SearchIcon
              size={13}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-ink"
            />
            <Input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search"
              aria-label="Search providers"
              className="h-8 pl-8"
              spellCheck={false}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConnecting(CUSTOM)}
          >
            <PlusIcon size={13} />
            Custom provider
          </Button>
        </SettingsGroupHead>
        {available.length === 0 ? (
          <p className="type-small text-muted-ink">
            No providers match “{query.trim()}”.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
            {available.map(p => (
              <ProviderCard
                key={p.id}
                providerId={p.id}
                name={p.name}
                detail={`${p.modelCount} ${p.modelCount === 1 ? 'model' : 'models'}`}
                recommended={p.id === RECOMMENDED_PROVIDER}
                // Only for someone who hasn't connected a provider yet; after that the list is just a list.
                quiet={
                  settings.credentials.length === 0 &&
                  quietOthers(available, p.id)
                }
                action={
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setConnecting(p.id)}
                  >
                    Connect
                  </Button>
                }
              />
            ))}
          </div>
        )}
      </SettingsGroup>

      {dialog}
    </>
  );
}

function connectedDetail(c: CredentialSummary, settings: AppSettings) {
  const host = c.baseURL ? new URL(c.baseURL).host : null;
  const count = settings.models.filter(m => m.credentialId === c.id).length;

  return [
    `${count} ${count === 1 ? 'model' : 'models'} enabled`,
    c.providerId === CUSTOM ? host : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
