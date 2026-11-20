import type {McpRequest, McpServerStatus, McpView} from '@n8n-loop/protocol';
import {CircleAlertIcon} from 'lucide-react';
import {useState} from 'react';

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
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

import {ServerDialog, type ServerEntry} from './server-dialog';
import {ServerRow} from './server-row';
import {serverRowActions} from './server-status';
import {useMcpView} from './use-mcp-view';

/** The MCP servers every project uses, and the secrets their configs refer to. */
export function McpPanel() {
  const {view, error, send, run} = useMcpView();
  const [dialog, setDialog] = useState<{server?: McpServerStatus} | null>(null);

  if (!view) return null;

  const save = async (entries: ServerEntry[], previous?: string) => {
    for (const {name, config} of entries)
      await send({type: 'mcp.save', name, config});

    if (previous && !entries.some(e => e.name === previous)) {
      await send({type: 'mcp.remove', name: previous});
    }
  };

  const rowActions = (s: McpServerStatus) =>
    serverRowActions(s, run, server => setDialog({server}));

  const servers = view.servers;

  return (
    <>
      <SettingsGroup>
        <SettingsGroupHead className="items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <SettingsGroupTitle>
              Servers <SettingsCount>{servers.length}</SettingsCount>
            </SettingsGroupTitle>
            <SettingsGroupHint title={view.globalFile}>
              Every project can use these.
            </SettingsGroupHint>
          </div>
          <Button size="sm" variant="outline" onClick={() => setDialog({})}>
            <PlusIcon size={13} />
            Add server
          </Button>
        </SettingsGroupHead>
        <SettingsCard>
          {servers.length === 0 ? (
            <p className="py-5 type-small text-muted-ink">No servers yet.</p>
          ) : (
            servers.map(s => (
              <ServerRow
                key={s.name}
                server={s}
                actions={rowActions(s)}
                canSaveSecrets={view.canSaveSecrets}
              />
            ))
          )}
        </SettingsCard>
      </SettingsGroup>

      <Secrets view={view} run={run} />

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
          where="in every project"
          onClose={() => setDialog(null)}
          onSave={entries => save(entries, dialog.server?.name)}
          secrets={{saved: view.secrets, canSave: view.canSaveSecrets}}
          taken={servers.map(s => s.name)}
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
              void run({
                type: 'mcp.setSecret',
                name: name.trim(),
                value,
              }).then(saved => {
                if (!saved) return;
                setName('');
                setValue('');
              });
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
