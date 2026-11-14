import type {
  ApprovalPolicy,
  Attachment,
  ModelSummary,
  NetworkAccess,
  SkillInfo,
} from '@n8n-loop/protocol';
import {CheckIcon, ChevronDownIcon} from 'lucide-react';
import {useRef} from 'react';

import {AttachmentChip} from '@/components/attachment-chip';
import {ChipSelect} from '@/components/chip-select';
import {EffortIcon, PaperclipIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {
  ComposerInput,
  type PendingAttachment,
  PendingChip,
  type Segment,
  useFileDrop,
} from '@/features/composer';
import {NETWORK_OPTIONS, POLICIES} from '@/features/settings';
import {capitalize, effortBars} from '@/lib/model-format';
import {cn} from '@/lib/utils';

import {modelName} from './parts';

/** What the box's controls set on the automation. */
export interface PromptSettings {
  modelId: string | null;
  effort: string | null;
  policy: ApprovalPolicy;
  network: NetworkAccess | null;
}

/** The level a model runs at for an automation: its own pick when the model offers it, else the model's setting. */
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
 * The automation's instructions, in the new thread box: link chips, `/` for skills, files, and the model, effort,
 * approvals and network pickers under it. Enter starts a new line; the page's button saves.
 */
export function PromptBox({
  initial,
  onChange,
  kept,
  onRemoveKept,
  pending,
  onAddFiles,
  onRemovePending,
  skills,
  models,
  defaultModelId,
  appNetwork,
  settings,
  onSettings,
}: {
  initial: Segment[];
  onChange: (segments: Segment[]) => void;
  /** Files the automation already has. */
  kept: readonly Attachment[];
  onRemoveKept: (id: string) => void;
  /** Files added since it was opened, saved with it. */
  pending: readonly PendingAttachment[];
  onAddFiles: (files: Iterable<File>) => void;
  onRemovePending: (key: string) => void;
  skills?: SkillInfo[];
  models: readonly ModelSummary[];
  defaultModelId: string | null;
  /** The app's network setting, which a run follows unless the automation picks its own. */
  appNetwork: NetworkAccess;
  settings: PromptSettings;
  onSettings: (patch: Partial<PromptSettings>) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const {dragging, handlers} = useFileDrop(files => onAddFiles(files));
  const {modelId, effort, policy} = settings;
  const network = settings.network ?? appNetwork;
  const model = models.find(m => m.id === (modelId ?? defaultModelId));
  const level = effectiveEffort(model, effort);

  /** Picks a model, and a level when one was chosen; the model's own level is saved as "follow the model". */
  const pick = (id: string | null, m: ModelSummary | undefined, l?: string) =>
    onSettings({
      modelId: id,
      effort: l && m && l !== m.effort ? l : null,
    });

  /** One entry in the model menu: a plain item, or a submenu of its effort levels. */
  const entry = (
    id: string | null,
    m: ModelSummary | undefined,
    label: string,
  ) => {
    const selected = id === modelId;
    const levels = m?.reasoning?.levels ?? [];

    if (!m || levels.length === 0)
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
          <DropdownMenuRadioGroup
            value={selected ? (effectiveEffort(m, effort) ?? '') : ''}
            onValueChange={l => typeof l === 'string' && pick(id, m, l)}
          >
            {levels.map(l => (
              <DropdownMenuRadioItem key={l} value={l}>
                {effortLabel(m, l)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  };

  const fallback = models.find(m => m.id === defaultModelId);

  return (
    <div
      {...handlers}
      className={cn(
        // The new thread box: same border, radius, shadow and padding.
        'relative flex flex-col gap-1 rounded-[16px] border border-hairline bg-surface pt-3 pr-3 pb-2 pl-4 shadow-(--shadow-md) transition-[border-color,box-shadow] duration-(--duration-fast) ease-(--ease-out) has-[[data-composer-input]:focus]:border-hairline-strong/30',
        dragging && 'border-accent-3/60',
      )}
    >
      {(kept.length > 0 || pending.length > 0) && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {kept.map(a => (
            <AttachmentChip
              key={a.id}
              name={a.name}
              onRemove={() => onRemoveKept(a.id)}
            />
          ))}
          {pending.map(a => (
            <PendingChip
              key={a.key}
              attachment={a}
              onRemove={() => onRemovePending(a.key)}
            />
          ))}
        </div>
      )}
      <ComposerInput
        initial={initial}
        disabled={false}
        minLines={4}
        label="What the agent should do"
        placeholder="Check my Linear issues and Slack mentions and give me a short brief…"
        onChange={onChange}
        onPasteFiles={files => onAddFiles(files)}
        skills={skills}
      />
      <div className="flex items-center gap-2">
        {/* Pulled left so the chips' text lines up with the text box, as in the composer. */}
        <div className="-ml-2 flex shrink-0 items-center gap-0">
          <Button
            variant="ghost"
            size="icon-sm"
            className="rounded-full text-muted-ink"
            onClick={() => picker.current?.click()}
            title="Attach files"
          >
            <PaperclipIcon />
          </Button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={e => {
              if (e.target.files) onAddFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {models.length > 0 && (
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="sm"
                          className="max-w-64 px-1.5 text-[0.75rem] font-normal"
                          aria-label="Model"
                        />
                      }
                    />
                  }
                >
                  {model?.reasoning && level && (
                    <EffortIcon
                      bars={effortBars(model.reasoning, level)}
                      size={12}
                    />
                  )}
                  <span className="min-w-0 truncate">
                    {modelName(models, modelId, defaultModelId)}
                  </span>
                  <ChevronDownIcon className="opacity-60" />
                </TooltipTrigger>
                <TooltipContent>Model</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="start" className="max-w-72 min-w-44">
                <DropdownMenuGroup>
                  {entry(
                    null,
                    fallback,
                    modelName(models, null, defaultModelId),
                  )}
                </DropdownMenuGroup>
                {[...new Set(models.map(m => m.providerName))].map(provider => (
                  <DropdownMenuGroup key={provider}>
                    <DropdownMenuLabel>{provider}</DropdownMenuLabel>
                    {models
                      .filter(m => m.providerName === provider)
                      .map(m => entry(m.id, m, m.name))}
                  </DropdownMenuGroup>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <ChipSelect
            icon={(() => {
              const P = POLICIES.find(p => p.value === policy) ?? POLICIES[0]!;

              return <P.icon size={12} />;
            })()}
            iconOnly
            tooltip="Approvals"
            label={POLICIES.find(p => p.value === policy)?.label}
            value={policy}
            aria-label="Approval policy"
            heading="Nobody's watching a run. What may it do on its own?"
            onValueChange={v => onSettings({policy: v as ApprovalPolicy})}
            options={POLICIES.map(p => ({
              value: p.value,
              label: p.label,
              description: p.detail,
              danger: p.value === 'yolo',
              icon: <p.icon size={12} />,
            }))}
          />
          <ChipSelect
            iconOnly
            tooltip="Network"
            label={NETWORK_OPTIONS.find(n => n.value === network)?.label}
            value={network}
            aria-label="Network for commands"
            heading="Internet access for a run's commands"
            // The app's setting is saved as "follow the app", so changing it in Settings later still applies.
            onValueChange={v =>
              onSettings({
                network: v === appNetwork ? null : (v as NetworkAccess),
              })
            }
            options={NETWORK_OPTIONS.map(n => ({
              value: n.value,
              label: n.label,
              description: n.detail,
              singleLineDescription: true,
              icon: <n.icon size={12} />,
            }))}
          />
        </div>
        <span className="min-w-0 flex-1 truncate pr-1 text-right type-caption text-muted-soft">
          {policy === 'read-only'
            ? "Can look, can't change anything"
            : policy === 'yolo'
              ? 'Runs everything unasked'
              : 'Waits in your Inbox when it needs approval'}
        </span>
      </div>
    </div>
  );
}
