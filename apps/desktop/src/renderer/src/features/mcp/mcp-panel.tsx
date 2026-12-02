import type {McpRequest, McpServerStatus, McpView} from '@n8n-loop/protocol';
import {CircleAlertIcon} from 'lucide-react';
import {useState} from 'react';

import {PlusIcon, XIcon} from '@/components/icons';
import {
  SettingsCard,
  SettingsCount,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

import {ServerDialog, type ServerEntry} from './server-dialog';
import {ServerRow} from './server-row';
import {serverRowActions} from './server-status';
import {signInFileOf} from './sign-in-clients';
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
      <SettingsSection
        title={
          <>
            Servers <SettingsCount>{servers.length}</SettingsCount>
          </>
        }
        hint="Every workspace can use these."
        hintTitle={view.globalFile}
        actions={
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => setDialog({})}
          >
            <PlusIcon size={13} />
            Add server
          </Button>
        }
      >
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
      </SettingsSection>

      <Secrets view={view} run={run} />

      {[
        ...view.problems.map(p => `${p.file}: ${p.error}`),
        ...(error ? [error] : []),
      ].map(message => (
        <Alert key={message} variant="destructive" className="my-4">
          <CircleAlertIcon />
          <AlertDescription className="whitespace-pre-wrap">
            {message}
          </AlertDescription>
        </Alert>
      ))}

      {dialog && (
        <ServerDialog
          server={dialog.server}
          where="in every workspace"
          onClose={() => setDialog(null)}
          onSave={entries => save(entries, dialog.server?.name)}
          secrets={{saved: view.secrets, canSave: view.canSaveSecrets}}
          signInFile={signInFileOf(view, send)}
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
    <SettingsSection
      title={
        <>
          Secrets <SettingsCount>{view.secrets.length}</SettingsCount>
        </>
      }
      hint={
        <>
          Tokens for server configs: write {'${NAME}'} in a command, environment
          value or header. Encrypted with your OS keychain; environment
          variables of the same name work too.
        </>
      }
    >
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
            className="flex items-center gap-2 max-md:w-full max-md:flex-wrap"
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
              className="font-mono max-md:min-w-[120px] max-md:flex-1"
              spellCheck={false}
            />
            <Input
              type="password"
              value={value}
              onChange={e => setValue(e.target.value)}
              placeholder="Value"
              aria-label="Secret value"
              className="max-md:min-w-[120px] max-md:flex-1"
              autoComplete="off"
            />
            <Button type="submit" size="sm" disabled={!name.trim() || !value}>
              Save
            </Button>
          </form>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}
