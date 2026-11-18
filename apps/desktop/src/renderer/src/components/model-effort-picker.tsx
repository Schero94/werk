import type {ModelSummary} from '@n8n-loop/protocol';
import {CheckIcon, ChevronDownIcon} from 'lucide-react';
import type {ReactNode} from 'react';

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
import {capitalize, effortBars} from '@/lib/model-format';
import {cn} from '@/lib/utils';

/** The level a model runs at: its own pick when the model offers it, else the model's setting. */
export function effectiveEffort(
  model: ModelSummary | undefined,
  effort: string | null,
): string | null {
  if (!model?.reasoning) return null;

  return effort && model.reasoning.levels.includes(effort)
    ? effort
    : model.effort;
}

const effortLabel = (model: ModelSummary, level: string) =>
  model.reasoning?.via === 'toggle' ? `Reasoning ${level}` : capitalize(level);

/**
 * The app's one model menu, used by the composer, automations and Factory: an optional "follow the default" entry,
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
  footer,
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
  /** Items under the models, e.g. "Add model…". */
  footer?: ReactNode;
  /** Which edge of the trigger the menu lines up with: "end" for a picker at the right of a settings row. */
  align?: 'start' | 'end';
  className?: string;
}) {
  const model = models.find(m => m.id === (modelId ?? defaultModelId));
  const level = effectiveEffort(model, effort);
  const fallback = models.find(m => m.id === defaultModelId);

  const pick = (id: string | null, m: ModelSummary | undefined, l?: string) =>
    onChange({modelId: id, effort: l && m && l !== m.effort ? l : null});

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
