import type {CredentialSummary, ModelSummary} from '@shared/types';

import {ChipSelect} from '@/components/chip-select';
import {EffortIcon, KeyIcon, XIcon} from '@/components/icons';
import {
  ItemDetail,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Button} from '@/components/ui/button';
import {
  capitalize,
  contextLimitOptions,
  effortBars,
  formatTokens,
} from '@/lib/model-format';

import type {ModelActions} from './models-tab';
import {ProviderAvatar} from './provider-avatar';

const NO_CREDENTIAL = '__none__';

export function ModelRow({
  model,
  credentials,
  actions,
  run,
}: {
  model: ModelSummary;
  credentials: CredentialSummary[];
  actions: ModelActions;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const detail = [
    model.providerName,
    `${formatTokens(model.contextWindow)} context`,
  ].join(' · ');

  const contextSetting = model.contextLimit ?? model.contextWindow;
  const contextSizes = contextLimitOptions(model.contextWindow, contextSetting);
  const usable = credentials.filter(
    c => c.adapter === model.adapter || c.id === model.credentialId,
  );

  const credentialName = credentials.find(
    c => c.id === model.credentialId,
  )?.name;

  return (
    <ItemRow>
      <ItemMain>
        <ProviderAvatar
          providerId={model.providerId}
          name={model.providerName}
        />
        <ItemText>
          <ItemName>{model.name}</ItemName>
          <ItemDetail title={model.baseURL ?? detail}>
            {detail}
            {model.keySource === 'missing' && (
              <span className="text-warning-ink"> · No credential</span>
            )}
          </ItemDetail>
        </ItemText>
        <ChipSelect
          small
          icon={<KeyIcon size={12} />}
          title="Credential"
          label={
            credentialName ??
            (model.keySource === 'env'
              ? 'Environment variable'
              : 'No credential')
          }
          value={model.credentialId ?? NO_CREDENTIAL}
          aria-label={`${model.name} credential`}
          onValueChange={value =>
            void run(() =>
              actions.update(model.id, {
                credentialId: value === NO_CREDENTIAL ? null : value,
              }),
            )
          }
          options={[
            {
              value: NO_CREDENTIAL,
              label:
                model.keySource === 'env'
                  ? 'Environment variable'
                  : 'No credential',
            },
            ...usable.map(c => ({value: c.id, label: c.name})),
          ]}
        />
        {model.reasoning && model.effort && (
          <ChipSelect
            small
            icon={
              <EffortIcon
                bars={effortBars(model.reasoning, model.effort)}
                size={12}
              />
            }
            title="Reasoning effort"
            label={capitalize(model.effort)}
            value={model.effort}
            aria-label={`${model.name} reasoning effort`}
            onValueChange={value =>
              void run(() => actions.update(model.id, {effort: value}))
            }
            options={model.reasoning.levels.map(l => ({
              value: l,
              label: capitalize(l),
            }))}
          />
        )}
        {contextSizes.length > 1 && (
          <ChipSelect
            small
            title="Context window threads on this model use; each thread can lower it from the model picker"
            label={`${formatTokens(contextSetting)} context`}
            value={String(contextSetting)}
            aria-label={`${model.name} context window`}
            onValueChange={value => {
              const n = Number(value);
              void run(() =>
                actions.update(model.id, {
                  contextLimit: n >= model.contextWindow ? null : n,
                }),
              );
            }}
            options={contextSizes.map(n => ({
              value: String(n),
              label: formatTokens(n),
            }))}
          />
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          title={`Remove ${model.name}`}
          onClick={() => void run(() => actions.remove(model.id))}
        >
          <XIcon size={13} />
        </Button>
      </ItemMain>
    </ItemRow>
  );
}
