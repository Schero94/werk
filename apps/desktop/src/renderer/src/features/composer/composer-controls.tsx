import type { ApprovalPolicy } from "@rokura/protocol";
import type { AppSettings, SessionInfo } from "@shared/types";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { ChipSelect } from "@/components/chip-select";
import { EffortIcon, ShieldIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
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
} from "@/components/ui/dropdown-menu";
import { POLICIES } from "@/features/settings";
import { capitalize, effortBars } from "@/lib/model-format";

type ModelInfo = AppSettings["models"][number];

const effortLabel = (model: ModelInfo, level: string) =>
  model.reasoning?.via === "toggle" ? `Reasoning ${level}` : capitalize(level);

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
  const currentModel = settings.models.find((m) => m.id === session.modelId);
  const reasoning = currentModel?.reasoning;

  const selectModel = async (model: ModelInfo, effort?: string) => {
    let next = await window.rokura.selectModel(model.id);
    if (effort && effort !== model.effort) next = await window.rokura.updateModel(model.id, { effort });
    onSettings(next);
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
                title={session.modelLabel ?? "Model"}
                aria-label="Model"
              />
            }
          >
            {currentModel && reasoning && currentModel.effort && (
              <EffortIcon bars={effortBars(reasoning, currentModel.effort)} size={12} />
            )}
            <span className="min-w-0 truncate">
              {currentModel
                ? currentModel.effort && reasoning
                  ? `${currentModel.name} · ${effortLabel(currentModel, currentModel.effort)}`
                  : currentModel.name
                : "Choose a model"}
            </span>
            <ChevronDownIcon className="opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-72 min-w-44">
            {[...new Set(settings.models.map((m) => m.providerName))].map((provider) => (
              <DropdownMenuGroup key={provider}>
                <DropdownMenuLabel>{provider}</DropdownMenuLabel>
                {settings.models
                  .filter((m) => m.providerName === provider)
                  .map((m) => {
                    const selected = m.id === session.modelId;
                    if (!m.reasoning || m.reasoning.levels.length === 0) {
                      return (
                        <DropdownMenuItem key={m.id} onClick={() => selectModel(m)}>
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
                          <DropdownMenuRadioGroup
                            value={selected ? (m.effort ?? "") : ""}
                            onValueChange={(level) => typeof level === "string" && selectModel(m, level)}
                          >
                            {m.reasoning.levels.map((l) => (
                              <DropdownMenuRadioItem key={l} value={l}>
                                {effortLabel(m, l)}
                              </DropdownMenuRadioItem>
                            ))}
                          </DropdownMenuRadioGroup>
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    );
                  })}
              </DropdownMenuGroup>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onAddModel}>Add model…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ChipSelect
        icon={<ShieldIcon size={12} />}
        title="Approval policy"
        label={POLICIES.find((p) => p.value === settings.policy)?.label}
        value={settings.policy}
        aria-label="Approval policy"
        onValueChange={async (value) =>
          onSettings(await window.rokura.updateSettings({ policy: value as ApprovalPolicy }))
        }
        options={POLICIES.map((p) => ({ value: p.value, label: p.label }))}
      />
    </>
  );
}
