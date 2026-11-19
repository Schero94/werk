import type {AppSettings, SessionInfo} from '@n8n-loop/protocol/host-api/types';

import {ApprovalsPicker, NetworkPicker} from '@/components/access-pickers';
import {ModelEffortPicker} from '@/components/model-effort-picker';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu';
import {host} from '@/lib/host';
import {contextLimitOptions, formatTokens} from '@/lib/model-format';

type ModelInfo = AppSettings['models'][number];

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
        <ModelEffortPicker
          models={settings.models}
          defaultModelId={null}
          modelId={session.modelId ?? null}
          effort={null}
          onChange={({modelId, effort}) => {
            const m = settings.models.find(x => x.id === modelId);
            if (m) void selectModel(m, effort ?? undefined);
          }}
          extra={(m, selected) => (selected ? contextMenu(m) : null)}
          footer={
            <DropdownMenuItem onClick={onAddModel}>Add model…</DropdownMenuItem>
          }
        />
      )}
      <ApprovalsPicker
        iconOnly
        value={policy}
        onChange={async value => {
          if (!value) return;
          onSettings(
            policyThread
              ? await host.settings({
                  type: 'settings.setThreadAccess',
                  threadId: policyThread,
                  policy: value,
                })
              : await host.updateSettings({policy: value}),
          );
        }}
      />
      <NetworkPicker
        iconOnly
        value={network}
        onChange={async value => {
          if (!value) return;
          onSettings(
            networkThread
              ? await host.settings({
                  type: 'settings.setThreadAccess',
                  threadId: networkThread,
                  network: value,
                })
              : await host.updateSettings({network: value}),
          );
        }}
      />
    </>
  );
}
