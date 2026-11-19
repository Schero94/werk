import type {AddModelInput} from '@n8n-loop/protocol/host-api/inputs';
import type {
  CredentialSummary,
  ModelSummary,
} from '@n8n-loop/protocol/host-api/types';
import {type ReactNode, useState} from 'react';

import {Field, FieldDescription, FieldLabel} from '@/components/field';
import {PageForm} from '@/components/page';
import {Button} from '@/components/ui/button';
import {DialogFooter} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {capitalize} from '@/lib/model-format';

const CUSTOM_REASONING: {
  id: string;
  label: string;
  value: string[] | 'toggle';
}[] = [
  {id: 'none', label: 'None', value: []},
  {id: 'toggle', label: 'On / off', value: 'toggle'},
  {id: 'basic', label: 'Low, medium, high', value: ['low', 'medium', 'high']},
  {
    id: 'full',
    label: 'Low to max',
    value: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
];

/** The reasoning option a saved model was added with; levels that match no option fall back to the closest. */
function reasoningOption(model: ModelSummary): string {
  const r = model.reasoning;
  if (!r) return 'none';
  if (r.via === 'toggle') return 'toggle';

  return (
    CUSTOM_REASONING.find(
      o => Array.isArray(o.value) && o.value.join() === r.levels.join(),
    )?.id ?? (r.levels.length > 3 ? 'full' : 'basic')
  );
}

/** The form for a custom model: blank to add one, or filled from `model` to edit it. */
export function CustomTab({
  credentials,
  defaultCredentialId,
  model,
  error,
  onCancel,
  onSubmit,
}: {
  credentials: CredentialSummary[];
  defaultCredentialId?: string;
  model?: ModelSummary;
  /** Shown just above the actions. */
  error?: ReactNode;
  onCancel: () => void;
  onSubmit: (inputs: AddModelInput[]) => void;
}) {
  const [name, setName] = useState(model?.name ?? '');
  const [modelId, setModelId] = useState(model?.modelId ?? '');
  const [credentialId, setCredentialId] = useState(
    model?.credentialId ?? defaultCredentialId ?? credentials[0]?.id ?? '',
  );

  const [contextWindow, setContextWindow] = useState(
    String(model?.contextWindow ?? 128000),
  );

  const [reasoning, setReasoning] = useState(
    model ? reasoningOption(model) : 'none',
  );

  const credential = credentials.find(c => c.id === credentialId);
  const valid =
    credential &&
    name.trim() &&
    modelId.trim() &&
    Number(contextWindow) >= 1000;

  return (
    <PageForm
      className="gap-5"
      onSubmit={e => {
        e.preventDefault();
        if (!valid) return;
        onSubmit([
          {
            kind: 'custom',
            name,
            modelId,
            credentialId,
            contextWindow: Number(contextWindow),
            reasoning: CUSTOM_REASONING.find(r => r.id === reasoning)!.value,
          },
        ]);
      }}
    >
      <Field>
        <FieldLabel htmlFor="custom-model-name">Name</FieldLabel>
        <Input
          id="custom-model-name"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Llama 3.3 70B"
          autoFocus
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="custom-model-id">Model ID</FieldLabel>
        <Input
          id="custom-model-id"
          value={modelId}
          onChange={e => setModelId(e.target.value)}
          placeholder="llama-3.3-70b-instruct"
          spellCheck={false}
        />
        <FieldDescription>
          Exactly what the provider's API expects.
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="custom-model-credential">Credential</FieldLabel>
        <Select
          value={credentials.length === 0 ? undefined : credentialId}
          onValueChange={value => value && setCredentialId(value)}
          disabled={credentials.length === 0}
          items={credentials.map(c => ({value: c.id, label: c.name}))}
        >
          <SelectTrigger id="custom-model-credential" className="w-full">
            <SelectValue placeholder="No credentials yet" />
          </SelectTrigger>
          <SelectContent>
            {credentials.map(c => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>
          {credential
            ? `Sends requests to ${credential.baseURL ?? `the official ${credential.providerName} API`}.`
            : 'Add a credential first: it holds the key, endpoint and API type this model uses.'}
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="custom-model-context">
          Context window (tokens)
        </FieldLabel>
        <Input
          id="custom-model-context"
          type="number"
          min={1000}
          value={contextWindow}
          onChange={e => setContextWindow(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="custom-model-reasoning">
          Reasoning effort
        </FieldLabel>
        <Select
          value={reasoning}
          onValueChange={value => value && setReasoning(value)}
          items={CUSTOM_REASONING.map(r => ({value: r.id, label: r.label}))}
        >
          <SelectTrigger id="custom-model-reasoning" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CUSTOM_REASONING.map(r => (
              <SelectItem key={r.id} value={r.id}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!model && reasoning !== 'none' && (
          <FieldDescription>
            Starts at {capitalize(reasoning === 'toggle' ? 'off' : 'low')}.
          </FieldDescription>
        )}
      </Field>
      {error}
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!valid}>
          {model ? 'Save' : 'Add model'}
        </Button>
      </DialogFooter>
    </PageForm>
  );
}
