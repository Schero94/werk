import type {AppSettings} from '@n8n-loop/protocol/host-api/types';
import {useState} from 'react';

import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

import type {Save} from './agent-tab';

/** Where cloud threads run: the Daytona account that makes their sandboxes, and a token for private repositories. */
export function CloudTab({
  settings,
  blurb,
  onSave,
}: {
  settings: AppSettings;
  blurb: string;
  onSave: Save;
}) {
  const {daytona} = settings;

  return (
    <>
      <SettingsHeader title="Cloud" description={blurb} />

      <SettingsGroup>
        <SettingsGroupHead>
          <div className="flex flex-col gap-0.5">
            <SettingsGroupTitle>Daytona</SettingsGroupTitle>
            <SettingsGroupHint>
              Each cloud thread gets its own Daytona sandbox. Keys are stored
              encrypted on the host and never shown again.
            </SettingsGroupHint>
          </div>
        </SettingsGroupHead>
        <SettingsCard>
          <SecretRow
            title="API key"
            description="From the Daytona dashboard, under API Keys."
            isSet={daytona.hasApiKey}
            onSave={value => onSave({daytonaApiKey: value})}
          />
          <TextRow
            title="API URL"
            description="Leave empty for Daytona's own cloud."
            value={daytona.apiUrl ?? ''}
            placeholder="https://app.daytona.io/api"
            onSave={value => onSave({daytonaApiUrl: value || null})}
          />
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsGroupHead>
          <div className="flex flex-col gap-0.5">
            <SettingsGroupTitle>Git</SettingsGroupTitle>
            <SettingsGroupHint>
              Sandboxes clone and push over HTTPS. Public repositories need no
              token.
            </SettingsGroupHint>
          </div>
        </SettingsGroupHead>
        <SettingsCard>
          <SecretRow
            title="Git token"
            description="A GitHub token with access to your private repositories."
            isSet={daytona.hasGitToken}
            onSave={value => onSave({gitToken: value})}
          />
        </SettingsCard>
      </SettingsGroup>
    </>
  );
}

/** A write-only secret: shows whether one is saved, takes a new one, and can clear it. */
function SecretRow({
  title,
  description,
  isSet,
  onSave,
}: {
  title: string;
  description: string;
  isSet: boolean;
  onSave: (value: string | null) => Promise<void>;
}) {
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);

  const save = async () => {
    if (!value.trim()) return;
    await onSave(value.trim());
    setValue('');
    setEditing(false);
  };

  return (
    <SettingsRow title={title} description={description}>
      {isSet && !editing ? (
        <>
          <span className="type-small text-muted-ink">Saved</span>
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-3"
            onClick={() => setEditing(true)}
          >
            Replace
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-3"
            onClick={() => void onSave(null)}
          >
            Remove
          </Button>
        </>
      ) : (
        <div className="flex w-80 items-center gap-2">
          <Input
            type="password"
            autoComplete="off"
            aria-label={title}
            className="h-8 flex-1"
            value={value}
            onChange={e => setValue(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') void save();

              if (e.key === 'Escape' && isSet) {
                e.stopPropagation();
                setEditing(false);
              }
            }}
          />
          <Button
            size="sm"
            className="h-8 px-3"
            disabled={!value.trim()}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      )}
    </SettingsRow>
  );
}

/** A plain text setting, saved when it loses focus or on Enter. */
function TextRow({
  title,
  description,
  value,
  placeholder,
  onSave,
}: {
  title: string;
  description: string;
  value: string;
  placeholder: string;
  onSave: (value: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);

  const commit = () => {
    if (draft.trim() !== value) void onSave(draft.trim());
  };

  return (
    <SettingsRow title={title} description={description}>
      <Input
        aria-label={title}
        className="h-8 w-80"
        value={draft}
        placeholder={placeholder}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => e.key === 'Enter' && commit()}
      />
    </SettingsRow>
  );
}
