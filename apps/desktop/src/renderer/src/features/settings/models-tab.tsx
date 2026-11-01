import type {
  AddModelInput,
  CredentialInput,
  CredentialUpdate,
  ModelUpdate,
} from '@shared/inputs';
import type {AppSettings} from '@shared/types';
import {CircleAlertIcon} from 'lucide-react';
import {useState} from 'react';

import {EmptyStateButton} from '@/components/empty-state';
import {PlusIcon, SparkIcon} from '@/components/icons';
import {InfoHint} from '@/components/info-hint';
import {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {ipcErrorMessage} from '@/lib/ipc-error';

import {AddCredentialDialog} from './add-credential-dialog';
import {AddModelDialog} from './add-model-dialog';
import type {Save} from './agent-tab';
import {CredentialRow} from './credential-row';
import {ModelRow} from './model-row';
import {TaskModels} from './task-models';

export interface CredentialActions {
  add: (input: CredentialInput) => Promise<void>;
  update: (id: string, update: CredentialUpdate) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export interface ModelActions {
  add: (inputs: AddModelInput[]) => Promise<void>;
  update: (id: string, update: ModelUpdate) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export function ModelsTab({
  settings,
  onModels,
  onCredentials,
  onSave,
}: {
  settings: AppSettings;
  onModels: ModelActions;
  onCredentials: CredentialActions;
  onSave: Save;
}) {
  const [adding, setAdding] = useState(false);
  const [addingCredential, setAddingCredential] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      setError(null);
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  };

  return (
    <>
      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Credentials</SettingsGroupTitle>
          <SettingsCount>{settings.credentials.length}</SettingsCount>
          <InfoHint>
            Models point to a credential. Keys are encrypted with your OS
            keychain and never leave this computer.
          </InfoHint>
          <span className="flex-1" />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setAddingCredential(true)}
          >
            <PlusIcon size={13} />
            Add credential
          </Button>
        </SettingsGroupHead>
        <SettingsCard>
          {settings.credentials.length === 0 ? (
            <EmptyStateButton
              icon={<PlusIcon size={16} />}
              title="Add your first credential"
              detail="A key for Anthropic, OpenAI, Baseten or any endpoint."
              onClick={() => setAddingCredential(true)}
            />
          ) : (
            settings.credentials.map(c => (
              <CredentialRow
                key={c.id}
                credential={c}
                actions={onCredentials}
                run={run}
              />
            ))
          )}
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Models</SettingsGroupTitle>
          <SettingsCount>{settings.models.length}</SettingsCount>
          <InfoHint>
            Enabled models appear in the model picker in the chat window.
          </InfoHint>
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <PlusIcon size={13} />
            Add model
          </Button>
        </SettingsGroupHead>
        <SettingsCard>
          {settings.models.length === 0 ? (
            <EmptyStateButton
              icon={<SparkIcon size={16} />}
              title="Add your first model"
              detail="Pick from Anthropic and OpenAI, or connect any model by hand."
              onClick={() => setAdding(true)}
            />
          ) : (
            settings.models.map(m => (
              <ModelRow
                key={m.id}
                model={m}
                credentials={settings.credentials}
                actions={onModels}
                run={run}
              />
            ))
          )}
        </SettingsCard>
      </SettingsGroup>

      <TaskModels
        settings={settings}
        onSave={update => run(() => onSave(update))}
      />

      {error && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {adding && (
        <AddModelDialog
          settings={settings}
          onClose={() => setAdding(false)}
          onAdd={onModels.add}
        />
      )}
      {addingCredential && (
        <AddCredentialDialog
          onClose={() => setAddingCredential(false)}
          onAdd={onCredentials.add}
        />
      )}
    </>
  );
}
