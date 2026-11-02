import type {
  McpRequest,
  McpScope,
  McpServerStatus,
  McpView,
} from '@rokura/protocol';
import {CircleAlertIcon} from 'lucide-react';
import {useState} from 'react';

import {EmptyStateButton} from '@/components/empty-state';
import {PlusIcon, XIcon} from '@/components/icons';
import {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
  SettingsRow,
} from '@/components/settings-group';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

import {ServerDialog, type ServerEntry} from './server-dialog';
import {ServerRow, serverRowActions} from './server-row';
import {useMcpView} from './use-mcp-view';

/** MCP servers for a project, or the global ones and secrets when `projectId` is null. */
export function McpPanel({projectId}: {projectId: string | null}) {
  const {view, error, send, run} = useMcpView(projectId);
  const [dialog, setDialog] = useState<{
    scope: McpScope;
    server?: McpServerStatus;
  } | null>(null);

  const target = projectId ? {projectId} : {};

  if (!view) return null;

  const save = async (
    scope: McpScope,
    entries: ServerEntry[],
    previous?: string,
  ) => {
    for (const {name, config} of entries)
      await send({type: 'mcp.save', scope, ...target, name, config});

    if (previous && !entries.some(e => e.name === previous)) {
      await send({type: 'mcp.remove', scope, ...target, name: previous});
    }
  };

  const rowActions = (s: McpServerStatus) =>
    serverRowActions(s, projectId, run, server =>
      setDialog({scope: server.scope, server}),
    );

  const projectServers = view.servers.filter(s => s.scope === 'project');
  const globalServers = view.servers.filter(s => s.scope === 'global');
  const mine = projectId ? projectServers : globalServers;
  const addHere = () => setDialog({scope: projectId ? 'project' : 'global'});

  return (
    <>
      {projectId && view.untrustedFiles.length > 0 && (
        <Alert>
          <CircleAlertIcon />
          <AlertTitle>
            This project's MCP servers are waiting for you
          </AlertTitle>
          <AlertDescription>
            {view.untrustedFiles.join(', ')} starts{' '}
            {projectServers
              .filter(s => s.state === 'untrusted')
              .map(s => s.name)
              .join(', ')}{' '}
            on this computer. Review the servers below, then trust the file to
            start them. Changes to it need trusting again.
          </AlertDescription>
          <AlertAction>
            <Button
              size="sm"
              onClick={() => void run({type: 'mcp.trust', projectId})}
            >
              Trust and start
            </Button>
          </AlertAction>
        </Alert>
      )}

      <SettingsGroup>
        <SettingsGroupHead className="items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <SettingsGroupTitle>
              {projectId ? 'MCP servers' : 'Servers'}{' '}
              <SettingsCount>{mine.length}</SettingsCount>
            </SettingsGroupTitle>
            <SettingsGroupHint>
              {projectId
                ? `Only this project's threads can use these. Saved in ${view.projectFile}; commit it to share them, with tokens kept out as \${NAME}.`
                : `Every project can use these. Saved in ${view.globalFile}.`}
            </SettingsGroupHint>
          </div>
          <Button size="sm" variant="outline" onClick={addHere}>
            <PlusIcon size={13} />
            Add server
          </Button>
        </SettingsGroupHead>
        <SettingsCard>
          {mine.length === 0 ? (
            <EmptyStateButton
              icon={<PlusIcon size={16} />}
              title="Add an MCP server"
              detail={
                projectId
                  ? "Give this project's threads tools from GitHub, a database, your docs, and more."
                  : 'Give every project tools from GitHub, Linear, a browser, and more.'
              }
              onClick={addHere}
            />
          ) : (
            mine.map(s => (
              <ServerRow key={s.name} server={s} actions={rowActions(s)} />
            ))
          )}
        </SettingsCard>
      </SettingsGroup>

      {projectId && globalServers.length > 0 && (
        <SettingsGroup>
          <SettingsGroupHead>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <SettingsGroupTitle>
                From settings{' '}
                <SettingsCount>{globalServers.length}</SettingsCount>
              </SettingsGroupTitle>
              <SettingsGroupHint>
                Servers every project gets. Turning one off here only affects
                this project.
              </SettingsGroupHint>
            </div>
          </SettingsGroupHead>
          <SettingsCard>
            {globalServers.map(s => (
              <ServerRow key={s.name} server={s} actions={rowActions(s)} />
            ))}
          </SettingsCard>
        </SettingsGroup>
      )}

      {!projectId && <Secrets view={view} run={run} />}

      {[
        ...view.problems.map(p => `${p.file}: ${p.error}`),
        ...(error ? [error] : []),
      ].map(message => (
        <Alert key={message} variant="destructive">
          <CircleAlertIcon />
          <AlertDescription className="whitespace-pre-wrap">
            {message}
          </AlertDescription>
        </Alert>
      ))}

      {dialog && (
        <ServerDialog
          server={dialog.server}
          where={
            dialog.scope === 'global' ? 'in every project' : 'in this project'
          }
          onClose={() => setDialog(null)}
          onSave={entries => save(dialog.scope, entries, dialog.server?.name)}
          secrets={{saved: view.secrets, canSave: view.canSaveSecrets}}
          taken={view.servers
            .filter(s => s.scope === dialog.scope)
            .map(s => s.name)}
        />
      )}
    </>
  );
}

function Secrets({
  view,
  run,
}: {
  view: McpView;
  run: (req: McpRequest) => Promise<boolean>;
}) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  if (!view.canSaveSecrets) return null;

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <SettingsGroupTitle>
            Secrets <SettingsCount>{view.secrets.length}</SettingsCount>
          </SettingsGroupTitle>
          <SettingsGroupHint>
            Tokens for server configs: write {'${NAME}'} in a command,
            environment value or header. Encrypted with your OS keychain;
            environment variables of the same name work too.
          </SettingsGroupHint>
        </div>
      </SettingsGroupHead>
      <SettingsCard>
        {view.secrets.map(secret => (
          <SettingsRow
            key={secret}
            title={<span className="font-mono">{secret}</span>}
            description="Saved"
          >
            <Button
              size="icon-sm"
              variant="ghost"
              title={`Delete ${secret}`}
              onClick={() =>
                confirm(`Delete the secret ${secret}?`) &&
                void run({type: 'mcp.setSecret', name: secret, value: null})
              }
            >
              <XIcon size={13} />
            </Button>
          </SettingsRow>
        ))}
        <SettingsRow title="Add a secret" description="A name and its value.">
          <form
            className="flex items-center gap-2"
            onSubmit={e => {
              e.preventDefault();
              void run({type: 'mcp.setSecret', name: name.trim(), value}).then(
                saved => {
                  if (!saved) return;
                  setName('');
                  setValue('');
                },
              );
            }}
          >
            <Input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="GITHUB_TOKEN"
              aria-label="Secret name"
              className="font-mono"
              spellCheck={false}
            />
            <Input
              type="password"
              value={value}
              onChange={e => setValue(e.target.value)}
              placeholder="Value"
              aria-label="Secret value"
              autoComplete="off"
            />
            <Button type="submit" size="sm" disabled={!name.trim() || !value}>
              Save
            </Button>
          </form>
        </SettingsRow>
      </SettingsCard>
    </SettingsGroup>
  );
}
