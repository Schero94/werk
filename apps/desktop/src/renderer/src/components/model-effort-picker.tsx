import type {ModelSummary} from '@n8n-loop/protocol';
import {CheckIcon, ChevronDownIcon} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {EffortIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {MobileSheet} from '@/features/mobile/mobile-sheet';
import {capitalize, effectiveEffort, effortBars} from '@/lib/model-format';
import {useIsMobile} from '@/lib/use-is-mobile';
import {cn} from '@/lib/utils';

const effortLabel = (model: ModelSummary, level: string) =>
  model.reasoning?.via === 'toggle' ? `Reasoning ${level}` : capitalize(level);

/**
 * The app's one model menu, used by the composer and bots: an optional "follow the default" entry,
 * then every model by provider, each with a submenu of its effort levels. A level equal to the model's own is saved
 * as null, "follow the model".
 */
export function ModelEffortPicker({
  models,
  defaultModelId,
  modelId,
  effort,
  defaultLabel,
  onChange,
  extra,
  mobileExtra,
  footer,
  mobileFooter,
  align = 'start',
  className,
}: {
  models: readonly ModelSummary[];
  /** The model a null `modelId` follows. */
  defaultModelId: string | null;
  modelId: string | null;
  effort: string | null;
  /** What the "follow the default" entry and the trigger say when `modelId` is null; without it there's no such entry. */
  defaultLabel?: string;
  onChange: (next: {modelId: string | null; effort: string | null}) => void;
  /** More of a model's submenu under its effort levels, e.g. the composer's context window. */
  extra?: (model: ModelSummary, selected: boolean) => ReactNode;
  /** Mobile sheet equivalent of `extra`, rendered inline under the selected model's effort pills. */
  mobileExtra?: (model: ModelSummary) => ReactNode;
  /** Items under the models, e.g. "Add model…". */
  footer?: ReactNode;
  /** Mobile sheet equivalent of `footer`, called with a close helper. */
  mobileFooter?: (close: () => void) => ReactNode;
  /** Which edge of the trigger the menu lines up with: "end" for a picker at the right of a settings row. */
  align?: 'start' | 'end';
  className?: string;
}) {
  const isMobile = useIsMobile();
  const [sheetOpen, setSheetOpen] = useState(false);
  const model = models.find(m => m.id === (modelId ?? defaultModelId));
  const level = effectiveEffort(model, effort);
  const fallback = models.find(m => m.id === defaultModelId);

  const pick = (id: string | null, m: ModelSummary | undefined, l?: string) =>
    onChange({modelId: id, effort: l && m && l !== m.effort ? l : null});

  const triggerLabel =
    modelId === null
      ? (defaultLabel ?? model?.name ?? 'Choose a model')
      : (model?.name ?? 'A removed model');

  if (isMobile) {
    const providers = [...new Set(models.map(m => m.providerName))];
    const activeLevels = model?.reasoning?.levels ?? [];
    const activeEffort = model ? (effectiveEffort(model, effort) ?? '') : '';

    return (
      <>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'min-w-0 max-w-full px-1.5 text-[0.75rem] font-normal',
            className,
          )}
          aria-label="Model"
          onClick={() => setSheetOpen(true)}
        >
          {model?.reasoning && level && (
            <EffortIcon bars={effortBars(model.reasoning, level)} size={12} />
          )}
          <span className="min-w-0 truncate">{triggerLabel}</span>
          <ChevronDownIcon className="shrink-0 opacity-60" />
        </Button>
        <MobileSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title="Model & reasoning"
          subtitle={model ? `${model.providerName} · ${model.name}` : undefined}
        >
          {model && (activeLevels.length > 0 || mobileExtra) && (
            <div className="flex flex-col gap-3 border-b border-hairline-soft bg-surface-soft/50 px-4 py-3">
              {activeLevels.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="type-caption font-medium text-muted-ink">
                    Reasoning effort
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {activeLevels.map(l => {
                      const active = activeEffort === l;

                      return (
                        <button
                          key={l}
                          type="button"
                          onClick={() => pick(modelId, model, l)}
                          className={cn(
                            'rounded-md border px-2.5 py-1 type-caption font-medium transition-colors',
                            active
                              ? 'border-ink bg-ink text-surface'
                              : 'border-hairline bg-surface text-ink hover:bg-floor-hover',
                          )}
                        >
                          {effortLabel(model, l)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {mobileExtra?.(model)}
            </div>
          )}
          <div className="flex flex-col gap-3 px-3 py-3">
            {defaultLabel !== undefined && (
              <button
                type="button"
                onClick={() => {
                  pick(null, fallback);
                  setSheetOpen(false);
                }}
                className={cn(
                  'flex items-center justify-between rounded-lg px-3 py-2.5 text-left type-small transition-colors',
                  modelId === null
                    ? 'bg-selected font-medium text-ink'
                    : 'text-ink hover:bg-floor-hover',
                )}
              >
                <span className="min-w-0 truncate">{defaultLabel}</span>
                {modelId === null && (
                  <CheckIcon size={15} className="shrink-0 text-ink" />
                )}
              </button>
            )}
            {providers.map(provider => (
              <div key={provider} className="flex flex-col gap-0.5">
                <div className="px-3 pb-1 type-caption font-medium text-muted-ink">
                  {provider}
                </div>
                {models
                  .filter(m => m.providerName === provider)
                  .map(m => {
                    const selected = m.id === modelId;

                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          pick(m.id, m);
                          if (!m.reasoning?.levels?.length) setSheetOpen(false);
                        }}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left type-small transition-colors',
                          selected
                            ? 'bg-selected font-medium text-ink'
                            : 'text-ink hover:bg-floor-hover',
                        )}
                      >
                        <span className="min-w-0 truncate">{m.name}</span>
                        {selected && (
                          <CheckIcon size={15} className="shrink-0 text-ink" />
                        )}
                      </button>
                    );
                  })}
              </div>
            ))}
            {mobileFooter && (
              <div className="border-t border-hairline-soft pt-2">
                {mobileFooter(() => setSheetOpen(false))}
              </div>
            )}
          </div>
        </MobileSheet>
      </>
    );
  }

  const entry = (
    id: string | null,
    m: ModelSummary | undefined,
    label: string,
  ) => {
    const selected = id === modelId;
    const levels = m?.reasoning?.levels ?? [];
    const more = m && extra ? extra(m, selected) : null;

    if (!m || (levels.length === 0 && !more))
      return (
        <DropdownMenuItem key={id ?? 'default'} onClick={() => pick(id, m)}>
          {label}
          {selected && <CheckIcon className="ml-auto" />}
        </DropdownMenuItem>
      );

    return (
      <DropdownMenuSub key={id ?? 'default'}>
        <DropdownMenuSubTrigger>
          {label}
          {selected && <CheckIcon className="ml-auto" />}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {levels.length > 0 && (
            <DropdownMenuRadioGroup
              value={selected ? (effectiveEffort(m, effort) ?? '') : ''}
              onValueChange={l => typeof l === 'string' && pick(id, m, l)}
            >
              {more && <DropdownMenuLabel>Effort</DropdownMenuLabel>}
              {levels.map(l => (
                <DropdownMenuRadioItem key={l} value={l}>
                  {effortLabel(m, l)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )}
          {levels.length > 0 && more && <DropdownMenuSeparator />}
          {more}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  };

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  className={cn(
                    'max-w-64 px-1.5 text-[0.75rem] font-normal',
                    className,
                  )}
                  aria-label="Model"
                />
              }
            />
          }
        >
          {model?.reasoning && level && (
            <EffortIcon bars={effortBars(model.reasoning, level)} size={12} />
          )}
          <span className="min-w-0 truncate">
            {modelId === null
              ? (defaultLabel ?? model?.name ?? 'Choose a model')
              : (model?.name ?? 'A removed model')}
          </span>
          <ChevronDownIcon className="opacity-60" />
        </TooltipTrigger>
        <TooltipContent>Model</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align={align} className="max-w-72 min-w-44">
        {defaultLabel !== undefined && (
          <DropdownMenuGroup>
            {entry(null, fallback, defaultLabel)}
          </DropdownMenuGroup>
        )}
        {[...new Set(models.map(m => m.providerName))].map(provider => (
          <DropdownMenuGroup key={provider}>
            <DropdownMenuLabel>{provider}</DropdownMenuLabel>
            {models
              .filter(m => m.providerName === provider)
              .map(m => entry(m.id, m, m.name))}
          </DropdownMenuGroup>
        ))}
        {footer && (
          <>
            <DropdownMenuSeparator />
            {footer}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
