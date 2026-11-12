import {
  type AppProposal,
  describeProposal,
  type McpRequest,
  type McpScope,
  type McpServerConfig,
  type McpView,
  mcpSecretRefs,
} from '@rokura/protocol';
import {CircleAlertIcon} from 'lucide-react';
import {useEffect, useId, useRef, useState} from 'react';

import {CheckIcon, PencilIcon, SpinnerIcon, XIcon} from '@/components/icons';
import {
  ProposalActions,
  ProposalBody,
  type ProposalCardProps,
  ProposalFrame,
  ProposalNote,
} from '@/components/proposal-card';
import {SettingsCard} from '@/components/settings-group';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {cn} from '@/lib/utils';

import {SecretFields, saveSecrets} from './secret-fields';
import {ServerDialog, type ServerEntry} from './server-dialog';
import {ServerRow, ServerTile, serverRowActions} from './server-row';
import {useMcpCatalog} from './use-mcp-catalog';
import {useMcpView} from './use-mcp-view';

type McpProposal = Extract<AppProposal, {domain: 'mcp'}>;
type SaveRequest = Extract<McpRequest, {type: 'mcp.save'}>;

const commandLine = (c: McpServerConfig) =>
  c.url ?? [c.command, ...(c.args ?? [])].join(' ');

/** Project or everywhere. Same height and corner as the buttons it sits beside. */
function ScopeSwitch({
  value,
  onValueChange,
  disabled,
}: {
  value: McpScope;
  onValueChange: (scope: McpScope) => void;
  disabled?: boolean;
}) {
  const name = useId();
  const options: {value: McpScope; label: string}[] = [
    {value: 'project', label: 'This project'},
    {value: 'global', label: 'All projects'},
  ];

  return (
    <div
      className={cn(
        'inline-flex h-7 items-center rounded-(--radius-control) bg-surface-card p-0.5',
        disabled && 'opacity-50',
      )}
    >
      {options.map(option => {
        const selected = value === option.value;

        return (
          <label
            key={option.value}
            className={cn(
              'inline-flex h-6 cursor-pointer items-center rounded-(--radius-xs) px-2.5 text-[0.8rem] font-medium transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
              selected
                ? 'bg-surface text-ink'
                : 'text-muted-ink hover:text-ink',
              disabled && 'pointer-events-none',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={selected}
              disabled={disabled}
              onChange={() => onValueChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        );
      })}
    </div>
  );
}

/**
 * A change to MCP servers the agent proposed. While it waits, the user can adjust it and enter the secrets it
 * needs; once applied it shows the server live, the way settings do.
 */
export function McpProposalCard({
  proposal,
  status,
  live = true,
  result,
  onAnswer,
}: ProposalCardProps<McpProposal>) {
  const {request} = proposal;
  const projectId = 'projectId' in request ? (request.projectId ?? null) : null;
  const {view, run} = useMcpView(projectId);
  if (!view) return null;

  if (status === 'rejected') {
    return (
      <ProposalNote icon={<XIcon size={12} />}>
        Declined: {describeProposal(proposal)}
      </ProposalNote>
    );
  }

  // A newer card in the thread shows this server live; this one just says what it did.
  if (status === 'approved' && !live)
    return (
      <ProposalNote icon={<CheckIcon size={12} />}>
        {result?.summary ?? describeProposal(proposal)}
      </ProposalNote>
    );

  if (status === 'approved')
    return (
      <Applied request={request} view={view} projectId={projectId} run={run} />
    );

  return request.type === 'mcp.save' ? (
    <PendingSave
      proposal={proposal}
      request={request}
      view={view}
      onAnswer={onAnswer}
    />
  ) : (
    <PendingChange proposal={proposal} view={view} onAnswer={onAnswer} />
  );
}

function Applied({
  request,
  view,
  projectId,
  run,
}: {
  request: McpRequest;
  view: McpView;
  projectId: string | null;
  run: (req: McpRequest) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  if (!('scope' in request)) return null;
  const where =
    request.scope === 'global' ? 'for all projects' : 'from this project';

  if (request.type === 'mcp.remove') {
    return (
      <ProposalNote icon={<CheckIcon size={12} />}>
        Removed {request.name} {where}
      </ProposalNote>
    );
  }

  const server = view.servers.find(
    s => s.scope === request.scope && s.name === request.name,
  );

  if (!server) {
    return (
      <ProposalNote icon={<CheckIcon size={12} />}>
        {request.name} is no longer set up
      </ProposalNote>
    );
  }

  const target = projectId ? {projectId} : {};

  return (
    <SettingsCard>
      <ServerRow
        server={server}
        canSaveSecrets={view.canSaveSecrets}
        actions={serverRowActions(server, projectId, run, () =>
          setEditing(true),
        )}
      />
      {editing && (
        <ServerDialog
          server={server}
          where={
            server.scope === 'global' ? 'in every project' : 'in this project'
          }
          onClose={() => setEditing(false)}
          onSave={async ([entry]) => {
            if (!entry) return;
            const ref = {scope: server.scope, ...target};
            await host.mcp({
              type: 'mcp.save',
              ...ref,
              name: entry.name,
              config: entry.config,
            });

            if (entry.name !== server.name)
              await host.mcp({
                type: 'mcp.remove',
                ...ref,
                name: server.name,
              });
          }}
        />
      )}
    </SettingsCard>
  );
}

function PendingSave({
  proposal,
  request,
  view,
  onAnswer,
}: {
  proposal: McpProposal;
  request: SaveRequest;
  view: McpView;
  onAnswer: ProposalCardProps<McpProposal>['onAnswer'];
}) {
  const [draft, setDraft] = useState(request);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const info = proposal.catalog;
  const catalogIcon = useMcpCatalog({id: info?.id}, Boolean(info))?.entries[0]
    ?.icon;

  const current = view.servers.find(
    s => s.scope === request.scope && s.name === request.name,
  );

  const existing = Boolean(current);
  // An update has no catalog entry, but the host already found the server's logo.
  const icon = catalogIcon ?? current?.icon;

  const proposedRefs = mcpSecretRefs(request.config);
  // The host knows which of the proposed secrets it has; ones added while editing are asked for unless saved.
  const asks = mcpSecretRefs(draft.config)
    .filter(
      n =>
        !view.secrets.includes(n) &&
        (proposal.missingSecrets?.includes(n) || !proposedRefs.includes(n)),
    )
    .map(name => info?.secrets.find(s => s.name === name) ?? {name});

  const ready =
    !view.canSaveSecrets || asks.every(s => secrets[s.name]?.trim());

  const approve = async () => {
    setBusy(true);
    setError(null);

    try {
      if (view.canSaveSecrets) await saveSecrets(asks, secrets);
      const changed = JSON.stringify(draft) !== JSON.stringify(request);
      await onAnswer(true, changed ? {...proposal, request: draft} : undefined);
    } catch (err) {
      setError(ipcErrorMessage(err));
      setBusy(false);
    }
  };

  const endpoint = commandLine(draft.config);

  return (
    <ProposalFrame>
      <ProposalBody>
        <div className="flex items-start gap-3">
          <ServerTile server={{icon, config: draft.config}} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate type-body-strong text-ink">
                {existing ? 'Update' : 'Add'} {info?.name ?? draft.name}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="-mr-1.5 shrink-0 text-muted-ink"
                onClick={() => setEditing(true)}
                disabled={busy}
              >
                <PencilIcon size={13} />
                Edit
              </Button>
            </div>
            {info?.description && (
              <p
                className="line-clamp-2 type-small text-body"
                title={info.description}
              >
                {info.description}
              </p>
            )}
            <p
              className={cn(
                'truncate type-caption font-mono text-muted-ink [--text-caption-size:11px]',
                info?.description && 'mt-0.5',
              )}
              title={endpoint}
            >
              {endpoint}
            </p>
          </div>
        </div>

        {info?.source === 'registry' && (
          <p className="type-caption text-muted-ink">
            From the public MCP registry; n8n Loop hasn't checked it. Add it
            only if you trust who published it.
          </p>
        )}
        {draft.config.command && (
          <p className="type-caption text-muted-ink">
            Runs on this computer as you, outside the sandbox.
          </p>
        )}

        {asks.length > 0 &&
          (view.canSaveSecrets ? (
            <SecretFields
              asks={asks}
              values={secrets}
              onChange={setSecrets}
              disabled={busy}
            />
          ) : (
            <p className="type-caption text-muted-ink">
              Set {asks.map(s => s.name).join(', ')} as{' '}
              {asks.length === 1
                ? 'an environment variable'
                : 'environment variables'}{' '}
              for n8n Loop first.
            </p>
          ))}

        {error && (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </ProposalBody>

      <ProposalActions
        leading={
          request.projectId && !existing ? (
            <ScopeSwitch
              value={draft.scope}
              disabled={busy}
              onValueChange={scope => setDraft({...draft, scope})}
            />
          ) : null
        }
      >
        <Button
          size="sm"
          variant="outline"
          onClick={() => void onAnswer(false)}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          onClick={() => void approve()}
          disabled={busy || !ready}
        >
          {busy && <SpinnerIcon size={13} />}
          {existing ? 'Save changes' : 'Add server'}
        </Button>
      </ProposalActions>

      {editing && (
        <ServerDialog
          server={{name: draft.name, config: draft.config}}
          where={
            draft.scope === 'global' ? 'in every project' : 'in this project'
          }
          onClose={() => setEditing(false)}
          onSave={async ([entry]: ServerEntry[]) => {
            if (entry)
              setDraft({...draft, name: entry.name, config: entry.config});
          }}
        />
      )}
    </ProposalFrame>
  );
}

function PendingChange({
  proposal,
  view,
  onAnswer,
}: {
  proposal: McpProposal;
  view: McpView;
  onAnswer: ProposalCardProps<McpProposal>['onAnswer'];
}) {
  const [busy, setBusy] = useState(false);
  const {request} = proposal;
  const server =
    'scope' in request
      ? view.servers.find(
          s => s.scope === request.scope && s.name === request.name,
        )
      : undefined;

  // The server got there on its own while the card waited, e.g. the user signed in from settings: nothing left to
  // ask, so it settles itself. Applying it is a no-op the agent hears about.
  const moot =
    server &&
    ((request.type === 'mcp.signIn' && server.state === 'connected') ||
      (request.type === 'mcp.setDisabled' &&
        request.disabled === (server.state === 'disabled')));

  const settled = useRef(false);
  useEffect(() => {
    if (!moot || settled.current) return;
    settled.current = true;
    void onAnswer(true).catch(() => {
      settled.current = false;
    });
  }, [moot, onAnswer]);

  if (!('scope' in request)) return null;

  const action =
    request.type === 'mcp.remove'
      ? {label: 'Remove', destructive: true}
      : request.type === 'mcp.setDisabled'
        ? {label: request.disabled ? 'Turn off' : 'Turn on'}
        : request.type === 'mcp.signIn'
          ? {label: 'Sign in'}
          : {label: 'Approve'};

  const answer = async (approved: boolean) => {
    setBusy(true);
    await onAnswer(approved).catch(() => setBusy(false));
  };

  const endpoint = server ? commandLine(server.config) : undefined;

  return (
    <ProposalFrame>
      <ProposalBody className="flex-row items-center">
        <ServerTile server={server ?? {config: {}}} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate type-body-strong text-ink">
            {describeProposal(proposal)}?
          </span>
          {endpoint && (
            <span
              className="truncate type-caption font-mono text-muted-ink [--text-caption-size:11px]"
              title={endpoint}
            >
              {endpoint}
            </span>
          )}
        </div>
      </ProposalBody>
      <ProposalActions>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void answer(false)}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          variant={'destructive' in action ? 'destructive' : 'default'}
          onClick={() => void answer(true)}
          disabled={busy}
        >
          {busy && <SpinnerIcon size={13} />}
          {action.label}
        </Button>
      </ProposalActions>
    </ProposalFrame>
  );
}
