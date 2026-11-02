import type {AdapterId} from '@rokura/protocol';
import type {CredentialInput} from '@shared/inputs';
import type {ProviderSummary} from '@shared/types';
import {CircleAlertIcon} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';

import {Field, FieldDescription, FieldLabel} from '@/components/field';
import {SearchSelect, type SearchSelectGroup} from '@/components/search-select';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {ipcErrorMessage} from '@/lib/ipc-error';

const CUSTOM = 'custom';
const PINNED = ['anthropic', 'openai'];

const ADAPTERS: {value: AdapterId; label: string}[] = [
  {value: 'openai-compatible', label: 'OpenAI-compatible'},
  {value: 'openai', label: 'OpenAI'},
  {value: 'anthropic', label: 'Anthropic'},
];

/**
 * Saves a key and endpoint that models can then point to. With `providerId` it connects that provider (or, for
 * "custom", any endpoint) and doesn't offer the provider picker.
 */
export function AddCredentialDialog({
  providerId: fixedProvider,
  onClose,
  onAdd,
}: {
  providerId?: string;
  onClose: () => void;
  onAdd: (input: CredentialInput) => Promise<void>;
}) {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [providerId, setProviderId] = useState(fixedProvider ?? 'anthropic');
  const [adapter, setAdapter] = useState<AdapterId>('openai-compatible');
  const [name, setName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseURL, setBaseURL] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.rokura.getProviders().then(setProviders);
  }, []);

  const provider = providers.find(p => p.id === providerId);
  const custom = providerId === CUSTOM;
  const effectiveAdapter = custom ? adapter : (provider?.adapter ?? 'openai');
  const needsURL = effectiveAdapter === 'openai-compatible';

  // Presets first, then a generic endpoint, then everything else alphabetically.
  const groups = useMemo<SearchSelectGroup[]>(() => {
    const option = (p: ProviderSummary) => ({value: p.id, label: p.name});

    return [
      {
        options: [
          ...PINNED.flatMap(id => providers.filter(p => p.id === id)).map(
            option,
          ),
          {value: CUSTOM, label: 'Custom endpoint', alwaysShown: true},
        ],
      },
      {
        label: 'More providers',
        options: providers.filter(p => !PINNED.includes(p.id)).map(option),
      },
    ];
  }, [providers]);

  const choose = (id: string | null) => {
    if (!id) return;
    setProviderId(id);
    setBaseURL('');
  };

  const valid =
    apiKey.trim() &&
    (!custom || !needsURL || baseURL.trim()) &&
    (custom || provider);

  const submit = async () => {
    if (!valid) return;

    try {
      await onAdd({
        name,
        providerId,
        adapter: custom ? adapter : undefined,
        baseURL: baseURL || undefined,
        apiKey,
      });

      onClose();
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={e => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {custom
                ? 'Add a custom provider'
                : fixedProvider
                  ? `Connect ${provider?.name ?? 'provider'}`
                  : 'Add a credential'}
            </DialogTitle>
            <DialogDescription>
              Your key is encrypted with your OS keychain and never leaves this
              computer.
              {!custom && provider?.envKey && (
                <>
                  {' '}
                  Setting <code>{provider.envKey}</code> in your environment
                  works too.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {!fixedProvider && (
            <Field>
              <FieldLabel htmlFor="credential-provider">Provider</FieldLabel>
              <SearchSelect
                id="credential-provider"
                className="w-full"
                value={providerId}
                onValueChange={choose}
                groups={groups}
                searchPlaceholder="Search providers"
              />
            </Field>
          )}
          {custom && (
            <Field>
              <FieldLabel htmlFor="credential-adapter">API type</FieldLabel>
              <Select
                value={adapter}
                onValueChange={value => value && setAdapter(value as AdapterId)}
                items={ADAPTERS}
              >
                <SelectTrigger id="credential-adapter" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ADAPTERS.map(a => (
                    <SelectItem key={a.value} value={a.value}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="credential-name">Name</FieldLabel>
            <Input
              id="credential-name"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={custom ? 'My endpoint' : (provider?.name ?? '')}
            />
            <FieldDescription>
              How you'll recognize it in the list.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="credential-key">API key</FieldLabel>
            <Input
              id="credential-key"
              type="password"
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          {(custom || needsURL || provider?.baseURL) && (
            <Field>
              <FieldLabel htmlFor="credential-url">Base URL</FieldLabel>
              <Input
                id="credential-url"
                value={baseURL}
                onChange={e => setBaseURL(e.target.value)}
                placeholder={provider?.baseURL ?? 'https://api.example.com/v1'}
                spellCheck={false}
              />
              <FieldDescription>
                {custom || !provider?.baseURL
                  ? 'Must use https://, except for a server on this computer (http://localhost).'
                  : 'Filled in for this provider. Change it only for a proxy or regional endpoint you trust: the key is sent there.'}
              </FieldDescription>
            </Field>
          )}
          {error && (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid}>
              {fixedProvider ? 'Connect' : 'Add credential'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
