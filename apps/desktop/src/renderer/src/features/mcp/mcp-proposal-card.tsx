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

import {type SecretAsk, SecretFields, saveSecrets} from './secret-fields';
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
  const {view, run, send} = useMcpView(projectId);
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

  if (request.type === 'mcp.signIn')
    return (
      <PendingSignIn
        proposal={proposal}
        request={request}
        view={view}
        run={run}
        onAnswer={onAnswer}
      />
    );

  return request.type === 'mcp.save' ? (
    <PendingSave
      proposal={proposal}
      request={request}
      view={view}
      run={run}
      send={send}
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
        readOnly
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
  run,
  send,
  onAnswer,
}: {
  proposal: McpProposal;
  request: SaveRequest;
  view: McpView;
  run: (req: McpRequest) => Promise<boolean>;
  /** Sends a request and shows the view it returns; throws its error. */
  send: (req: McpRequest) => Promise<void>;
  onAnswer: ProposalCardProps<McpProposal>['onAnswer'];
}) {
  const [draft, setDraft] = useState(request);
  // Saved from the card and now connecting: the agent keeps waiting until the server works or the user cancels.
  const [saved, setSaved] = useState<{
    request: SaveRequest;
    existed: boolean;
  } | null>(null);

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
  // A server added by hand has neither, so the host looks up the logo of the site behind its url.
  const url = !info && !current?.icon ? draft.config.url : undefined;
  const urlIcon = useMcpCatalog({url}, Boolean(url))?.icon;
  // An update has no catalog entry, but the host already found the server's logo.
  const icon = catalogIcon ?? current?.icon ?? urlIcon;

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
      setSecrets({});
      await send(draft);
      setSaved({request: draft, existed: existing});
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (saved) {
    const s = saved.request;
    const changed = JSON.stringify(s) !== JSON.stringify(request);

    return (
      <PendingSignIn
        proposal={{...proposal, request: s}}
        request={{
          type: 'mcp.signIn',
          scope: s.scope,
          ...(s.projectId ? {projectId: s.projectId} : {}),
          name: s.name,
        }}
        view={view}
        run={run}
        title={`${saved.existed ? 'Update' : 'Add'} ${info?.name ?? s.name}`}
        secretInfo={info?.secrets}
        onAnswer={approved =>
          approved
            ? onAnswer(true, changed ? {...proposal, request: s} : undefined)
            : onAnswer(false)
        }
      />
    );
  }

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

type SignInRequest = Extract<McpRequest, {type: 'mcp.signIn'}>;

/**
 * Connecting a server that needs the user, while the agent waits. Sign in opens the browser right from the card, Edit
 * changes the server's address, headers or command (say, to use a token instead), and the card asks for any secret
 * the config needs. It stays open through failed attempts and settles itself once the server connects; Cancel lets
 * the agent go on without it.
 */
function PendingSignIn({
  proposal,
  request,
  view,
  run,
  onAnswer,
  title,
  secretInfo,
}: {
  proposal: McpProposal;
  request: SignInRequest;
  view: McpView;
  run: (req: McpRequest) => Promise<boolean>;
  onAnswer: (approved: boolean) => Promise<void>;
  /** Overrides the heading, e.g. for a server the user just added from the card. */
  title?: string;
  /** What the catalog says about the server's secrets: labels and where to get them. */
  secretInfo?: SecretAsk[];
}) {
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const server = view.servers.find(
    s => s.scope === request.scope && s.name === request.name,
  );

  const connected = server?.state === 'connected';
  const ref = {
    scope: request.scope,
    ...(request.projectId ? {projectId: request.projectId} : {}),
    name: request.name,
  };

  // Connected, or nothing left to wait for here (turned off, or a project the user hasn't trusted yet): the agent
  // hears how it ended up.
  const done =
    connected || server?.state === 'disabled' || server?.state === 'untrusted';

  const settled = useRef(false);
  useEffect(() => {
    if (!done || settled.current) return;
    settled.current = true;
    void onAnswer(true).catch(() => {
      settled.current = false;
    });
  }, [done, onAnswer]);

  const act = async (work: () => Promise<unknown>) => {
    setStarting(true);
    setError(null);

    try {
      await work();
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setStarting(false);
    }
  };

  // A server whose config carries its own credentials (a token header or env) can't be fixed by signing in: when it
  // fails, the card asks for its secrets again so the user can replace one the server rejected, as often as needed.
  const hasAuthHeader = Object.keys(server?.config.headers ?? {}).some(
    h => h.toLowerCase() === 'authorization',
  );

  const missing = server?.missingSecrets ?? [];
  const refs = server ? mcpSecretRefs(server.config) : [];
  const broken =
    server?.state === 'error' ||
    (server?.state === 'needs-auth' && hasAuthHeader);

  const asks =
    broken && view.canSaveSecrets
      ? refs.map(name => secretInfo?.find(s => s.name === name) ?? {name})
      : [];

  const needsSecrets = asks.some(a => missing.includes(a.name));
  const typed = asks.filter(a => secrets[a.name]?.trim());

  // A remote server can take a token instead of a sign-in, e.g. Slack, whose sign-in Rokura can't register for.
  const tokenName = `${request.name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_TOKEN`;
  const tokenAsk =
    server?.config.url &&
    view.canSaveSecrets &&
    (server.state === 'needs-auth' || server.state === 'authorizing') &&
    !hasAuthHeader
      ? [{name: tokenName}]
      : [];

  const [token, setToken] = useState<Record<string, string>>({});
  // Signing in and pasting a token are two ways to do one thing, so the card shows one at a time and the footer
  // button always does the one on screen.
  const [tokenMode, setTokenMode] = useState(false);
  const usingToken = tokenMode && tokenAsk.length > 0;
  const connectWithToken = () =>
    act(async () => {
      if (!server) return;
      await saveSecrets(tokenAsk, token);
      setToken({});
      await host.mcp({
        type: 'mcp.save',
        ...ref,
        config: {
          ...server.config,
          headers: {
            ...server.config.headers,
            Authorization: `Bearer \${${tokenName}}`,
          },
        },
      });
    });

  const signIn = () => act(() => run({type: 'mcp.signIn', ...ref}));
  const retry = () => act(() => run({type: 'mcp.restart', ...ref}));
  const saveAndConnect = () =>
    act(async () => {
      await saveSecrets(typed, secrets);
      setSecrets({});
      await run({type: 'mcp.restart', ...ref});
    });

  const cancel = async () => {
    setBusy(true);
    await onAnswer(false).catch(() => setBusy(false));
  };

  const authorizing = server?.state === 'authorizing';
  const failed =
    (server?.state === 'needs-auth' && Boolean(server.error)) ||
    (broken && !needsSecrets);

  const endpoint = server ? commandLine(server.config) : undefined;
  const waiting =
    server?.state === 'starting' || server?.state === 'idle' || connected;

  const status = !server
    ? `${request.name} is no longer set up.`
    : connected
      ? 'Connected'
      : usingToken
        ? `Paste a token for ${request.name} to connect without signing in.`
        : authorizing
          ? 'Finish signing in in your browser…'
          : needsSecrets
            ? 'Paste the value below. It is saved encrypted on this computer.'
            : broken && asks.length > 0
              ? `Couldn't connect. Paste a new ${asks.length === 1 ? 'value' : 'value for any that changed'} and try again, or cancel to go on without it.`
              : server.state === 'error'
                ? "Couldn't connect. Try again, edit the server, or cancel to go on without it."
                : failed
                  ? "Sign-in didn't finish. Try again, edit the server, or cancel to go on without it."
                  : server.state === 'needs-auth'
                    ? 'The agent is waiting for you to sign in.'
                    : 'Connecting…';

  const primary = !server
    ? null
    : usingToken
      ? {label: 'Save and connect', run: connectWithToken}
      : broken && (needsSecrets || typed.length > 0)
        ? {
            label: needsSecrets ? 'Save and connect' : 'Save and try again',
            run: saveAndConnect,
          }
        : broken
          ? {label: 'Try again', run: retry}
          : server.state === 'needs-auth'
            ? {label: failed ? 'Try again' : 'Sign in', run: signIn}
            : authorizing
              ? {label: 'Open it again', run: signIn}
              : null;

  const ready = usingToken
    ? Boolean(token[tokenName]?.trim())
    : asks.every(a => !missing.includes(a.name) || secrets[a.name]?.trim());

  return (
    <ProposalFrame>
      <ProposalBody>
        <div className="flex items-center gap-3">
          <ServerTile server={server ?? {config: {}}} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate type-body-strong text-ink">
                {title ??
                  (server && (!server.config.url || hasAuthHeader)
                    ? `Connect ${request.name}`
                    : describeProposal(proposal))}
              </span>
              {server && !connected && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="-mr-1.5 shrink-0 text-muted-ink"
                  onClick={() => setEditing(true)}
                  disabled={busy || starting}
                >
                  <PencilIcon size={13} />
                  Edit
                </Button>
              )}
            </div>
            {endpoint && (
              <span
                className="truncate type-caption font-mono text-muted-ink [--text-caption-size:11px]"
                title={endpoint}
              >
                {endpoint}
              </span>
            )}
          </div>
        </div>
        <p
          className={cn(
            'flex items-center gap-1.5 type-caption',
            failed ? 'text-error-ink' : 'text-muted-ink',
          )}
        >
          {((authorizing && !usingToken) || waiting) && (
            <SpinnerIcon size={12} />
          )}
          {status}
        </p>
        {failed && !usingToken && server?.error && (
          <pre className="max-h-32 overflow-auto rounded-(--radius-control) bg-surface-card px-3 py-2 whitespace-pre-wrap font-mono text-[11px] text-error-ink">
            {server.error}
          </pre>
        )}
        {asks.length > 0 && (
          <SecretFields
            asks={asks}
            values={secrets}
            onChange={setSecrets}
            disabled={busy || starting}
            saved={asks.map(a => a.name).filter(n => !missing.includes(n))}
          />
        )}
        {usingToken && (
          <form
            onSubmit={e => {
              e.preventDefault();
              if (ready && !busy && !starting) void connectWithToken();
            }}
          >
            <SecretFields
              asks={tokenAsk}
              values={token}
              onChange={setToken}
              disabled={busy || starting}
            />
          </form>
        )}
        {tokenAsk.length > 0 && (
          <div>
            <Button
              size="sm"
              variant="link"
              className="h-auto p-0 type-caption text-muted-ink"
              onClick={() => {
                setTokenMode(m => !m);
                setError(null);
              }}
              disabled={busy || starting}
            >
              {usingToken ? 'Sign in instead' : 'Use a token instead'}
            </Button>
          </div>
        )}
        {!view.canSaveSecrets && server?.missingSecrets?.length ? (
          <p className="type-caption text-muted-ink">
            Set {server.missingSecrets.join(', ')} as environment variables for
            n8n Loop first.
          </p>
        ) : null}
        {error && (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </ProposalBody>
      <ProposalActions>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void cancel()}
          disabled={busy || connected}
        >
          Cancel
        </Button>
        {primary && (
          <Button
            size="sm"
            onClick={() => void primary.run()}
            disabled={busy || starting || !ready}
          >
            {starting && <SpinnerIcon size={13} />}
            {primary.label}
          </Button>
        )}
      </ProposalActions>

      {editing && server && (
        <ServerDialog
          server={{name: server.name, config: server.config}}
          where={
            server.scope === 'global' ? 'in every project' : 'in this project'
          }
          onClose={() => setEditing(false)}
          // The agent is waiting on this server, so it keeps its name; only how it connects changes.
          onSave={async ([entry]: ServerEntry[]) => {
            if (!entry) return;
            await act(() =>
              host.mcp({type: 'mcp.save', ...ref, config: entry.config}),
            );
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
    request.type === 'mcp.setDisabled' &&
    request.disabled === (server.state === 'disabled');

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
