import type {ApprovalPolicy, NetworkAccess} from '@n8n-loop/protocol';
import type {AppSettings, SessionInfo} from '@n8n-loop/protocol/host-api/types';
import {CheckIcon, ChevronDownIcon, ShieldCheckIcon} from 'lucide-react';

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
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {NETWORK_OPTIONS, POLICIES} from '@/features/settings';
import {host} from '@/lib/host';
import {
  capitalize,
  contextLimitOptions,
  effortBars,
  formatTokens,
} from '@/lib/model-format';

type ModelInfo = AppSettings['models'][number];

const PolicyIcon = ({policy}: {policy: ApprovalPolicy}) => {
  const Icon = POLICIES.find(p => p.value === policy)?.icon ?? ShieldCheckIcon;

  return <Icon size={12} />;
};

const effortLabel = (model: ModelInfo, level: string) =>
  model.reasoning?.via === 'toggle' ? `Reasoning ${level}` : capitalize(level);

/** The model, reasoning effort, approval policy and network pickers in the composer's footer. */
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
  // An automation's run keeps its own approvals and network: show those, and change them on the thread alone.
  const policyThread = session.threadPolicy ? threadId : null;
  const networkThread = session.threadNetwork ? threadId : null;
  const policy = (policyThread && session.threadPolicy) || settings.policy;
  const network = (networkThread && session.threadNetwork) || settings.network;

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
            </TooltipTrigger>
            <TooltipContent>Model</TooltipContent>
          </Tooltip>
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
        icon={<PolicyIcon policy={policy} />}
        iconOnly
        tooltip="Approvals"
        label={POLICIES.find(p => p.value === policy)?.label}
        value={policy}
        aria-label="Approval policy"
        heading="How should n8n Loop's actions be approved?"
        onValueChange={async value =>
          onSettings(
            policyThread
              ? await host.settings({
                  type: 'settings.setThreadAccess',
                  threadId: policyThread,
                  policy: value as ApprovalPolicy,
                })
              : await host.updateSettings({policy: value as ApprovalPolicy}),
          )
        }
        options={POLICIES.map(p => ({
          value: p.value,
          label: p.label,
          description: p.detail,
          danger: p.value === 'yolo',
          icon: <PolicyIcon policy={p.value as ApprovalPolicy} />,
        }))}
      />
      <ChipSelect
        iconOnly
        tooltip="Network"
        label={NETWORK_OPTIONS.find(n => n.value === network)?.label}
        value={network}
        aria-label="Network for commands"
        heading="Internet access for commands"
        onValueChange={async value =>
          onSettings(
            networkThread
              ? await host.settings({
                  type: 'settings.setThreadAccess',
                  threadId: networkThread,
                  network: value as NetworkAccess,
                })
              : await host.updateSettings({network: value as NetworkAccess}),
          )
        }
        options={NETWORK_OPTIONS.map(n => ({
          value: n.value,
          label: n.label,
          description: n.detail,
          singleLineDescription: true,
          icon: <n.icon size={12} />,
        }))}
      />
    </>
  );
}
