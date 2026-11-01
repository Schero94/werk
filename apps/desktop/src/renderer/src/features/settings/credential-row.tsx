import type {CredentialUpdate} from '@shared/inputs';
import type {CredentialSummary} from '@shared/types';
import {useState} from 'react';

import {Field, FieldLabel} from '@/components/field';
import {PencilIcon, XIcon} from '@/components/icons';
import {
  ItemDetail,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

import type {CredentialActions} from './models-tab';
import {ProviderAvatar} from './provider-avatar';

export function CredentialRow({
  credential,
  actions,
  run,
}: {
  credential: CredentialSummary;
  actions: CredentialActions;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(credential.name);
  const [baseURL, setBaseURL] = useState(credential.baseURL ?? '');
  const [key, setKey] = useState('');
  const host = credential.baseURL ? new URL(credential.baseURL).host : null;
  const detail = [
    credential.providerName,
    host,
    `${credential.modelCount} ${credential.modelCount === 1 ? 'model' : 'models'}`,
  ]
    .filter(Boolean)
    .join(' · ');

  const problem = credential.hasKey ? null : 'No key saved';

  return (
    <ItemRow>
      <ItemMain>
        <ProviderAvatar
          providerId={credential.providerId}
          name={credential.name}
        />
        <ItemText>
          <ItemName>{credential.name}</ItemName>
          <ItemDetail title={detail}>
            {detail}
            {problem && <span className="text-warning-ink"> · {problem}</span>}
          </ItemDetail>
        </ItemText>
        <Button
          size="icon-sm"
          variant="ghost"
          title="Edit"
          onClick={() => setEditing(v => !v)}
          aria-expanded={editing}
        >
          <PencilIcon size={13} />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          title={`Remove ${credential.name}`}
          onClick={() => {
            if (
              credential.modelCount === 0 ||
              confirm(
                `Remove "${credential.name}"? ${credential.modelCount} model(s) will have no credential until you pick another.`,
              )
            ) {
              void run(() => actions.remove(credential.id));
            }
          }}
        >
          <XIcon size={13} />
        </Button>
      </ItemMain>
      {editing && (
        // The left padding lines the fields up with the row's text, past the 36px ItemIcon and its gap.
        <form
          className="flex flex-col gap-3 pl-12"
          onSubmit={e => {
            e.preventDefault();
            void run(async () => {
              const update: CredentialUpdate = {};
              if (name.trim() && name !== credential.name) update.name = name;
              if (baseURL !== (credential.baseURL ?? ''))
                update.baseURL = baseURL;
              if (key) update.apiKey = key;
              if (Object.keys(update).length > 0)
                await actions.update(credential.id, update);
              setKey('');
              setEditing(false);
            });
          }}
        >
          <Field className="flex flex-col gap-1">
            <FieldLabel htmlFor={`${credential.id}-name`}>Name</FieldLabel>
            <Input
              id={`${credential.id}-name`}
              value={name}
              onChange={e => setName(e.target.value)}
              aria-label="Name"
            />
          </Field>
          {(credential.adapter === 'openai-compatible' ||
            credential.baseURL) && (
            <Field className="flex flex-col gap-1">
              <FieldLabel htmlFor={`${credential.id}-url`}>Base URL</FieldLabel>
              <Input
                id={`${credential.id}-url`}
                value={baseURL}
                onChange={e => setBaseURL(e.target.value)}
                spellCheck={false}
                aria-label="Base URL"
              />
            </Field>
          )}
          <Field className="flex flex-col gap-1">
            <FieldLabel htmlFor={`${credential.id}-key`}>API key</FieldLabel>
            <Input
              id={`${credential.id}-key`}
              type="password"
              value={key}
              onChange={e => setKey(e.target.value)}
              placeholder="Leave empty to keep the current key"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              aria-label="New API key"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm">
              Save
            </Button>
          </div>
        </form>
      )}
    </ItemRow>
  );
}
