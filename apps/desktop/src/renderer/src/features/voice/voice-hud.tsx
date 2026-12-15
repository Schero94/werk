import {
  AlertCircleIcon,
  CheckIcon,
  Loader2Icon,
  MicIcon,
  MicOffIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from 'lucide-react';
import {useEffect, useState} from 'react';

import {Notice, type NoticeAction} from '@/components/ui/notice';
import {cn} from '@/lib/utils';

import type {VoiceControlState} from './use-voice-control';
import type {VoiceAppBridge, VoiceAppSnapshot} from './voice-types';

interface VoiceHudProps {
  voice: VoiceControlState;
  bridge: VoiceAppBridge;
  snapshot: VoiceAppSnapshot;
  onOpenModelsSettings: () => void;
}

const BAR_WEIGHTS = [0.5, 0.95, 0.72, 0.42] as const;

function LevelBars({level, active}: {level: number; active: boolean}) {
  return (
    <span
      className="flex h-4 w-4 shrink-0 items-center justify-center gap-[2px]"
      aria-hidden="true"
    >
      {BAR_WEIGHTS.map((w, i) => {
        const pct = active
          ? Math.max(24, Math.min(100, Math.round((0.2 + level * w) * 100)))
          : 24;

        return (
          <span
            key={i}
            className={cn(
              'w-[2px] rounded-full transition-[height,background-color] duration-75',
              active ? 'bg-cta' : 'bg-muted-ink/40',
            )}
            style={{height: `${pct}%`}}
          />
        );
      })}
    </span>
  );
}

export function VoiceHud({
  voice,
  bridge,
  snapshot,
  onOpenModelsSettings,
}: VoiceHudProps) {
  const [actionsExpanded, setActionsExpanded] = useState(false);

  useEffect(() => {
    voice.sync(bridge, snapshot);
  }, [voice, bridge, snapshot]);

  if (!voice.active) return null;

  const isError = voice.status === 'error';
  const isConnecting = voice.status === 'connecting';
  const isThinking = voice.status === 'thinking';
  const isListening =
    voice.status === 'listening' &&
    !voice.muted &&
    (voice.mode === 'vad' || voice.pttHeld);

  const missingKey = Boolean(
    voice.error && /openai api key|openai_api_key/i.test(voice.error),
  );

  const visibleActions = voice.actions.slice(0, 4);
  const hasMultipleActions = visibleActions.length > 1;
  const isStackExpanded = hasMultipleActions && actionsExpanded;
  const latestAction = visibleActions[0];
  const olderActions = visibleActions.slice(1);

  if (isError) {
    const errorTitle = missingKey
      ? 'OpenAI API key required'
      : voice.micDenied
        ? 'Microphone access required'
        : 'Voice control error';

    const errorDetail = missingKey
      ? 'Add one under Settings → Models to use voice control.'
      : (voice.error ?? 'Could not connect to OpenAI Realtime.');

    const errorActions: NoticeAction[] = [];

    if (missingKey) {
      errorActions.push({
        label: 'Open Model Settings',
        primary: true,
        onClick: () => {
          voice.stop();
          onOpenModelsSettings();
        },
      });
    } else if (voice.micDenied) {
      errorActions.push({
        label: 'Grant Mic Access',
        primary: true,
        onClick: () => void voice.requestMicPermission(),
      });
    }

    errorActions.push({
      label: 'Retry',
      primary: errorActions.length === 0,
      onClick: () => void voice.start(),
    });

    return (
      <div
        className="pointer-events-none fixed top-11 right-4 z-50 flex flex-col items-end"
        role="region"
        aria-label="Voice Control"
      >
        <div className="pointer-events-auto animate-in fade-in-0 slide-in-from-top-1 duration-150">
          <Notice
            tone={missingKey || voice.micDenied ? 'warning' : 'error'}
            title={errorTitle}
            lines={[errorDetail]}
            actions={errorActions}
            onDismiss={voice.stop}
          />
        </div>
      </div>
    );
  }

  const statusText = (() => {
    if (isConnecting) return 'Connecting...';
    if (voice.transcript) return voice.transcript;
    if (isThinking) return 'Running...';
    if (voice.muted) return 'Muted';
    if (voice.mode === 'ptt')
      return voice.pttHeld ? 'Listening...' : 'Hold Space to talk';

    return 'Listening...';
  })();

  const isMutedText = !voice.transcript;

  return (
    <div
      className="pointer-events-none fixed top-11 right-4 z-50 flex flex-col items-end gap-1.5"
      role="region"
      aria-label="Voice Control"
    >
      {/* Primary voice control pill */}
      <div
        className={cn(
          'pointer-events-auto flex max-w-[420px] min-w-[240px] items-center gap-2.5 rounded-full border border-hairline bg-surface-card/92 px-3 py-1.5 shadow-md backdrop-blur-2xl backdrop-saturate-150',
          'animate-in fade-in-0 slide-in-from-top-1 duration-150',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {/* Leading indicator */}
          <div className="flex size-5 shrink-0 items-center justify-center">
            {isConnecting || isThinking ? (
              <Loader2Icon className="size-3.5 animate-spin text-muted-ink" />
            ) : voice.muted ? (
              <MicOffIcon className="size-3.5 text-muted-ink" />
            ) : (
              <LevelBars level={voice.level} active={isListening} />
            )}
          </div>

          {/* Primary text */}
          <p
            className={cn(
              'min-w-0 flex-1 truncate text-[13px] leading-snug',
              isMutedText ? 'text-muted-ink' : 'font-medium text-ink',
            )}
          >
            {statusText}
          </p>

          {/* Compact controls */}
          <div className="flex shrink-0 items-center gap-0.5 border-l border-hairline/70 pl-2">
            <button
              type="button"
              onClick={() =>
                voice.setMode(voice.mode === 'vad' ? 'ptt' : 'vad')
              }
              onMouseDown={
                voice.mode === 'ptt' ? () => voice.pttStart() : undefined
              }
              onMouseUp={
                voice.mode === 'ptt' ? () => voice.pttEnd() : undefined
              }
              title={
                voice.mode === 'vad'
                  ? 'Continuous listening (click for Push-to-Talk)'
                  : 'Push-to-Talk with Space (click for Continuous)'
              }
              className={cn(
                'flex h-6 items-center rounded-full px-2 text-[11.5px] font-medium transition-colors',
                voice.mode === 'vad'
                  ? 'text-ink hover:bg-surface-strong/70'
                  : voice.pttHeld
                    ? 'bg-ink text-surface'
                    : 'text-ink/80 hover:bg-surface-strong/70 hover:text-ink',
              )}
            >
              {voice.mode === 'vad' ? 'Live' : 'Space'}
            </button>

            <button
              type="button"
              onClick={voice.toggleSpokenReplies}
              title={
                voice.spokenReplies
                  ? 'Spoken replies on (click for silent)'
                  : 'Silent mode (click for spoken replies)'
              }
              className={cn(
                'flex size-6 items-center justify-center rounded-full transition-colors',
                voice.spokenReplies
                  ? 'text-ink hover:bg-surface-strong/70'
                  : 'text-muted-ink hover:bg-surface-strong/70 hover:text-ink',
              )}
            >
              {voice.spokenReplies ? (
                <Volume2Icon className="size-3.5" />
              ) : (
                <VolumeXIcon className="size-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={voice.toggleMute}
              title={voice.muted ? 'Unmute microphone' : 'Mute microphone'}
              className={cn(
                'flex size-6 items-center justify-center rounded-full transition-colors',
                voice.muted
                  ? 'bg-danger/15 text-danger'
                  : 'text-ink/80 hover:bg-surface-strong/70 hover:text-ink',
              )}
            >
              {voice.muted ? (
                <MicOffIcon className="size-3.5" />
              ) : (
                <MicIcon className="size-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={voice.stop}
              title="Stop Voice Control (Esc)"
              className="flex size-6 items-center justify-center rounded-full text-muted-ink transition-colors hover:bg-surface-strong/70 hover:text-ink"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Action bubbles underneath (collapsed stack when multiple, expands on hover) */}
      {latestAction ? (
        <div
          className="pointer-events-auto flex flex-col items-end"
          onMouseEnter={() => {
            if (hasMultipleActions) setActionsExpanded(true);
          }}
          onMouseLeave={() => setActionsExpanded(false)}
        >
          {/* Latest action bubble */}
          <div
            className={cn(
              'relative z-20 flex max-w-[360px] items-center gap-1.5 rounded-full border bg-surface-card/92 px-3 py-1 text-[12px] shadow-sm backdrop-blur-2xl backdrop-saturate-150 transition-colors duration-150',
              'animate-in fade-in-0 slide-in-from-top-1 duration-150',
              !latestAction.ok
                ? 'border-danger/35 text-danger'
                : 'border-hairline font-medium text-ink',
            )}
          >
            {latestAction.ok ? (
              <CheckIcon className="size-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" />
            ) : (
              <AlertCircleIcon className="size-3.5 shrink-0 text-danger" />
            )}
            <span className="truncate">{latestAction.summary}</span>
            {hasMultipleActions ? (
              <span
                className={cn(
                  'ml-0.5 shrink-0 rounded-full bg-surface-strong/80 px-1.5 py-px text-[10.5px] font-medium text-muted-ink tabular-nums transition-opacity duration-150',
                  isStackExpanded ? 'opacity-0' : 'opacity-100',
                )}
              >
                +{olderActions.length}
              </span>
            ) : null}
          </div>

          {/* Stacked peek edge when collapsed */}
          {hasMultipleActions ? (
            <div
              aria-hidden="true"
              className={cn(
                'relative z-10 mr-3.5 transition-all duration-200 ease-out',
                isStackExpanded
                  ? 'mt-0 h-0 w-0 opacity-0'
                  : '-mt-1 h-2 w-[calc(100%-28px)] max-w-[260px] min-w-[96px] rounded-b-full border-x border-b border-hairline/70 bg-surface-card/70 shadow-xs backdrop-blur-xl opacity-100',
              )}
            />
          ) : null}

          {/* Older actions, smoothly expanded on hover */}
          {hasMultipleActions ? (
            <div
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-200 ease-out',
                isStackExpanded
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'pointer-events-none grid-rows-[0fr] opacity-0',
              )}
            >
              <div className="flex flex-col items-end overflow-hidden">
                {olderActions.map(act => (
                  <div key={act.id} className="pt-1">
                    <div
                      className={cn(
                        'flex max-w-[360px] items-center gap-1.5 rounded-full border bg-surface-card/90 px-3 py-1 text-[12px] shadow-sm backdrop-blur-2xl backdrop-saturate-150',
                        !act.ok
                          ? 'border-danger/35 text-danger'
                          : 'border-hairline/75 text-muted-ink',
                      )}
                    >
                      {act.ok ? (
                        <CheckIcon className="size-3.5 shrink-0 text-muted-ink" />
                      ) : (
                        <AlertCircleIcon className="size-3.5 shrink-0 text-danger" />
                      )}
                      <span className="truncate">{act.summary}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
