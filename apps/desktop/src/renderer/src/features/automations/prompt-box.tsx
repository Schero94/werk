import type {
  ApprovalPolicy,
  Attachment,
  ModelSummary,
  NetworkAccess,
  SkillInfo,
} from '@n8n-loop/protocol';
import {useRef} from 'react';

import {ApprovalsPicker, NetworkPicker} from '@/components/access-pickers';
import {AttachmentChip} from '@/components/attachment-chip';
import {PaperclipIcon} from '@/components/icons';
import {
  effectiveEffort,
  ModelEffortPicker,
} from '@/components/model-effort-picker';
import {Button} from '@/components/ui/button';
import {
  ComposerInput,
  type PendingAttachment,
  PendingChip,
  type Segment,
  useFileDrop,
} from '@/features/composer';
import {cn} from '@/lib/utils';

import {modelName} from './parts';

/** What the box's controls set on the automation. */
export interface PromptSettings {
  modelId: string | null;
  effort: string | null;
  policy: ApprovalPolicy;
  network: NetworkAccess | null;
}

export {effectiveEffort};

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
            <ModelEffortPicker
              models={models}
              defaultModelId={defaultModelId}
              modelId={modelId}
              effort={effort}
              defaultLabel={modelName(models, null, defaultModelId)}
              onChange={onSettings}
            />
          )}
          <ApprovalsPicker
            iconOnly
            value={policy}
            heading="Nobody's watching a run. What may it do on its own?"
            onChange={v => v && onSettings({policy: v})}
          />
          <NetworkPicker
            iconOnly
            value={network}
            heading="Internet access for a run's commands"
            // The app's setting is saved as "follow the app", so changing it in Settings later still applies.
            onChange={v =>
              v && onSettings({network: v === appNetwork ? null : v})
            }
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
