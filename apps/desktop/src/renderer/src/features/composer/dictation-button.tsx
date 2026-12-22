import {CheckIcon, MicIcon} from 'lucide-react';
import {useEffect} from 'react';

import {SpinnerIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {useSettings} from '@/features/settings/use-settings';
import {useMicChoice, useMics} from '@/features/voice/use-mic';
import {dismissNotice, showNotice} from '@/lib/notify';
import {cn} from '@/lib/utils';

import {type DictationState, useDictation} from './use-dictation';

const NEEDS_MODEL_NOTICE = 'dictation-needs-key';

const STATUS: Record<DictationState, string> = {
  idle: '',
  connecting: 'Starting…',
  listening: 'Click to stop',
  finishing: 'Transcribing…',
};

/**
 * The composer's mic: a click starts and stops dictation, a right-click picks the microphone. While it records, a
 * waveform shows what the app hears, so a silent mic is plain to see.
 */
export function DictationButton({
  onText,
  onOpenSettings,
  blockedBy,
  disabled,
}: {
  onText: (text: string, segmentStart: boolean) => void;
  /** Opens Settings → Models, where the user connects a model that can hear audio. */
  onOpenSettings: () => void;
  /** Why the mic can't record now, e.g. voice control is listening. Stops a recording in progress. */
  blockedBy?: string;
  /** The composer takes no text: a recording in progress is dropped. */
  disabled?: boolean;
}) {
  const settings = useSettings();
  const models = settings?.dictationModels ?? [];
  const model =
    models.find(m => m.id === settings?.dictationModelId) ?? models[0];

  const dictation = useDictation(model?.id ?? null, onText, onOpenSettings);
  const [mic, setMic] = useMicChoice();
  const mics = useMics();

  const {state, toggle, cancel} = dictation;
  useEffect(() => {
    if (disabled) cancel();
    else if (blockedBy && state === 'listening') toggle();
  }, [disabled, blockedBy, state, toggle, cancel]);

  const idle = dictation.state === 'idle';
  const busy =
    dictation.state === 'connecting' || dictation.state === 'finishing';

  const explainMissingModel = () =>
    showNotice({
      id: NEEDS_MODEL_NOTICE,
      tone: 'warning',
      title: 'No model for dictation',
      lines: ['Connect OpenAI, Google, OpenRouter or a gateway.'],
      actions: [
        {
          label: 'Open Models',
          primary: true,
          onClick: () => {
            dismissNotice(NEEDS_MODEL_NOTICE);
            onOpenSettings();
          },
        },
      ],
    });

  const title = !idle
    ? dictation.state === 'listening'
      ? 'Stop dictating'
      : 'Cancel dictation'
    : (blockedBy ??
      (!model
        ? 'Dictation needs a model that can hear audio. Connect one in Settings → Models.'
        : model.live
          ? `Dictate with ${model.name}`
          : `Dictate with ${model.name}: the text comes when you stop`));

  return (
    <>
      {!idle && (
        <span
          className="flex items-center gap-1.5 text-xs text-muted-ink"
          aria-live="polite"
        >
          {dictation.state === 'listening' && (
            <span className="flex h-4 items-center gap-px" aria-hidden>
              {dictation.levels.map((level, i) => (
                <span
                  key={i}
                  className="w-0.5 rounded-full bg-danger transition-[height] duration-75"
                  style={{
                    height: `${Math.max(2, Math.round(Math.min(1, level) * 16))}px`,
                  }}
                />
              ))}
            </span>
          )}
          {STATUS[dictation.state]}
        </span>
      )}
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                'shrink-0 rounded-full text-muted-ink',
                dictation.state === 'listening' &&
                  'bg-danger/15 text-danger hover:bg-danger/25',
                busy && 'bg-floor-hover text-ink',
                idle && !model && 'opacity-50',
              )}
              onClick={!idle || model ? dictation.toggle : explainMissingModel}
              disabled={idle && (disabled || Boolean(blockedBy))}
              aria-pressed={!idle}
              title={title}
            >
              {busy ? <SpinnerIcon size={13} /> : <MicIcon />}
            </Button>
          }
        />
        <ContextMenuContent className="min-w-56">
          <ContextMenuGroup>
            <ContextMenuLabel>Microphone</ContextMenuLabel>
            {[{deviceId: null, label: 'System default'}, ...mics].map(m => (
              <ContextMenuItem
                key={m.deviceId ?? 'default'}
                onClick={() => setMic(m.deviceId)}
              >
                <span className="min-w-0 flex-1 truncate">
                  {m.label || 'Microphone'}
                </span>
                {(m.deviceId === mic ||
                  (!m.deviceId && !mics.some(d => d.deviceId === mic))) && (
                  <CheckIcon size={12} className="text-muted-soft" />
                )}
              </ContextMenuItem>
            ))}
          </ContextMenuGroup>
        </ContextMenuContent>
      </ContextMenu>
    </>
  );
}
