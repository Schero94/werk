import type {ApprovalPolicy} from '@rokura/protocol';
import type {AppSettings, SessionInfo} from '@rokura/protocol/host-api/types';
import {
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  HandIcon,
  type LucideIcon,
  ShieldCheckIcon,
  ZapIcon,
} from 'lucide-react';

import {ChipSelect} from '@/components/chip-select';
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
import {POLICIES} from '@/features/settings';
import {host} from '@/lib/host';
import {
  capitalize,
  contextLimitOptions,
  effortBars,
  formatTokens,
} from '@/lib/model-format';

type ModelInfo = AppSettings['models'][number];

/** One icon per approval policy, from looking only to running everything unasked. */
const POLICY_ICONS: Record<ApprovalPolicy, LucideIcon> = {
  'read-only': EyeIcon,
  ask: HandIcon,
  auto: ShieldCheckIcon,
  yolo: ZapIcon,
};

const PolicyIcon = ({policy}: {policy: ApprovalPolicy}) => {
  const Icon = POLICY_ICONS[policy] ?? ShieldCheckIcon;

  return <Icon size={12} />;
};

const effortLabel = (model: ModelInfo, level: string) =>
  model.reasoning?.via === 'toggle' ? `Reasoning ${level}` : capitalize(level);

/** The model, reasoning effort and approval policy pickers in the composer's footer. */
export function ComposerControls({
  settings,
  session,
  onSettings,
  onAddModel,
}: {
  settings: AppSettings;
  session: SessionInfo;
  onSettings: (settings: AppSettings) => void;
  onAddModel: () => void;
}) {
  const currentModel = settings.models.find(m => m.id === session.modelId);
  const reasoning = currentModel?.reasoning;

  const selectModel = async (model: ModelInfo, effort?: string) => {
    let next = await host.selectModel(model.id);
    if (effort && effort !== model.effort)
      next = await host.updateModel(model.id, {effort});
    onSettings(next);
  };

  // In a thread the choice is that thread's; before the first message there's no thread yet, so it sets the model's.
  const threadId = session.threadId;

  const setContext = async (m: ModelInfo, value: string) => {
    const n = Number(value);
    // Picking the model's own setting drops the thread's override, so later changes in Settings still apply.
    const next = threadId
      ? await host.settings({
          type: 'settings.setThreadContext',
          threadId,
          contextLimit: n === (m.contextLimit ?? m.contextWindow) ? null : n,
        })
      : await host.updateModel(m.id, {
          contextLimit: n >= m.contextWindow ? null : n,
        });

    onSettings(next);
  };

  const contextMenu = (m: ModelInfo) => {
    const current =
      (threadId ? session.threadContextLimit : null) ??
      m.contextLimit ??
      m.contextWindow;

    const sizes = contextLimitOptions(m.contextWindow, current);
    if (sizes.length < 2) return null;

    return (
      <DropdownMenuGroup>
        <DropdownMenuLabel>Context window</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={String(current)}
          onValueChange={v => typeof v === 'string' && setContext(m, v)}
        >
          {sizes.map(n => (
            <DropdownMenuRadioItem key={n} value={String(n)}>
              {formatTokens(n)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    );
  };

  return (
    <>
      {settings.models.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="max-w-64 px-1.5 text-[0.75rem] font-normal"
                title={
                  currentModel?.effort && reasoning
                    ? `${currentModel.name} · ${effortLabel(currentModel, currentModel.effort)}`
                    : (session.modelLabel ?? 'Model')
                }
                aria-label="Model"
              />
            }
          >
            {currentModel && reasoning && currentModel.effort && (
              <EffortIcon
                bars={effortBars(reasoning, currentModel.effort)}
                size={12}
              />
            )}
            <span className="min-w-0 truncate">
              {currentModel ? currentModel.name : 'Choose a model'}
            </span>
            <ChevronDownIcon className="opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-72 min-w-44">
            {[...new Set(settings.models.map(m => m.providerName))].map(
              provider => (
                <DropdownMenuGroup key={provider}>
                  <DropdownMenuLabel>{provider}</DropdownMenuLabel>
                  {settings.models
                    .filter(m => m.providerName === provider)
                    .map(m => {
                      const selected = m.id === session.modelId;
                      const context = selected ? contextMenu(m) : null;
                      const hasEffort = Boolean(
                        m.reasoning && m.reasoning.levels.length > 0,
                      );

                      if (!hasEffort && !context) {
                        return (
                          <DropdownMenuItem
                            key={m.id}
                            onClick={() => selectModel(m)}
                          >
                            {m.name}
                            {selected && <CheckIcon className="ml-auto" />}
                          </DropdownMenuItem>
                        );
                      }

                      return (
                        <DropdownMenuSub key={m.id}>
                          <DropdownMenuSubTrigger>
                            {m.name}
                            {selected && <CheckIcon className="ml-auto" />}
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            {m.reasoning && hasEffort ? (
                              <DropdownMenuRadioGroup
                                value={selected ? (m.effort ?? '') : ''}
                                onValueChange={level =>
                                  typeof level === 'string' &&
                                  selectModel(m, level)
                                }
                              >
                                {context && (
                                  <DropdownMenuLabel>Effort</DropdownMenuLabel>
                                )}
                                {m.reasoning.levels.map(l => (
                                  <DropdownMenuRadioItem key={l} value={l}>
                                    {effortLabel(m, l)}
                                  </DropdownMenuRadioItem>
                                ))}
                              </DropdownMenuRadioGroup>
                            ) : null}
                            {hasEffort && context && <DropdownMenuSeparator />}
                            {context}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      );
                    })}
                </DropdownMenuGroup>
              ),
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onAddModel}>Add model…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ChipSelect
        icon={<PolicyIcon policy={settings.policy} />}
        iconOnly
        title={`Approval policy: ${POLICIES.find(p => p.value === settings.policy)?.label ?? settings.policy}`}
        label={POLICIES.find(p => p.value === settings.policy)?.label}
        value={settings.policy}
        aria-label="Approval policy"
        onValueChange={async value =>
          onSettings(
            await host.updateSettings({
              policy: value as ApprovalPolicy,
            }),
          )
        }
        options={POLICIES.map(p => ({
          value: p.value,
          label: p.label,
          icon: <PolicyIcon policy={p.value as ApprovalPolicy} />,
        }))}
      />
    </>
  );
}
