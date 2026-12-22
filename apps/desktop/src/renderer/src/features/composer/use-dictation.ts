import {useCallback, useEffect, useRef, useState} from 'react';

import {
  bytesToBase64,
  PcmAudioBridge,
} from '@/features/voice/ws-realtime-clients';
import {host, local} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {dismissNotice, notify, showNotice} from '@/lib/notify';

export type DictationState = 'idle' | 'connecting' | 'listening' | 'finishing';

/** The sample rate the host expects dictation audio in. */
const SAMPLE_RATE = 24_000;
/** How many recent mic levels the waveform shows: one second at the meter's 20 a second. */
const WAVE_BARS = 20;
const SILENT_WAVE: number[] = Array<number>(WAVE_BARS).fill(0);

interface Session {
  id: string | null;
  mic: PcmAudioBridge;
  /** Whether the mic gave anything but silence: a blocked or unsupported mic records zeros. */
  heard: boolean;
}

/**
 * Dictation in the composer. The window only records the mic and passes it on; the host picks the model, talks to it,
 * and sends the text back as `dictationEvent`s.
 */
export function useDictation(
  modelId: string | null,
  onText: (text: string, segmentStart: boolean) => void,
  /** Opens the settings where the user picks the microphone. */
  onOpenSettings: () => void,
) {
  const [state, setState] = useState<DictationState>('idle');
  const [levels, setLevels] = useState(SILENT_WAVE);
  const callbacks = useRef({onText, onOpenSettings});
  const session = useRef<Session | null>(null);

  useEffect(() => {
    callbacks.current = {onText, onOpenSettings};
  }, [onText, onOpenSettings]);

  /** Ends the session here; `cancel` also tells the host to drop what it has not sent back yet. */
  const end = useCallback((cancel: boolean) => {
    const s = session.current;
    if (!s) return;
    session.current = null;
    s.mic.stop();
    if (cancel && s.id) void host.dictationStop(s.id, true).catch(() => {});
    setLevels(SILENT_WAVE);
    setState('idle');
  }, []);

  useEffect(
    () =>
      host.onDictationEvent(event => {
        if (event.id !== session.current?.id) return;
        if (event.type === 'text')
          callbacks.current.onText(event.text, event.segmentStart);
        else if (event.type === 'error') notify(event.message, 'error');
        else end(false);
      }),
    [end],
  );

  const start = useCallback(async () => {
    const s: Session = {id: null, mic: new PcmAudioBridge(), heard: false};
    session.current = s;
    setState('connecting');

    try {
      const desktop = local();

      if (desktop) {
        let mic = await desktop.voiceMicStatus();
        if (mic === 'not-determined')
          mic = await desktop.voiceRequestMicPermission();
        if (mic === 'denied' || mic === 'restricted')
          throw new Error(
            'Microphone access is off. Turn it on in Privacy & Security.',
          );
      }

      const {id} = await host.dictationStart(modelId);
      s.id = id;
      // Cancelled while the host was connecting.
      if (session.current !== s) return void host.dictationStop(id, true);

      await s.mic.start({
        targetSampleRate: SAMPLE_RATE,
        onChunk: pcm =>
          void host.dictationAudio(id, bytesToBase64(pcm)).catch(() => {}),
        onLevel: level => {
          if (level > 0) s.heard = true;
          setLevels(prev => [...prev.slice(1), level]);
        },
      });

      if (session.current === s) setState('listening');
    } catch (err) {
      if (session.current !== s) return;
      notify(ipcErrorMessage(err), 'error');
      end(true);
    }
  }, [modelId, end]);

  /** Stops the mic; the text for what was said still comes, then the host's `end`. */
  const finish = useCallback(() => {
    const s = session.current;
    if (!s?.id) return;
    s.mic.stop();

    if (!s.heard) {
      const desktop = local();
      showNotice({
        id: 'dictation-silent-mic',
        tone: 'warning',
        title: 'No sound from your microphone',
        lines: ['Try another microphone.'],
        actions: [
          {
            label: 'Choose microphone',
            primary: true,
            onClick: () => {
              dismissNotice('dictation-silent-mic');
              callbacks.current.onOpenSettings();
            },
          },
          ...(desktop
            ? [
                {
                  label: 'Mac settings',
                  onClick: () => {
                    dismissNotice('dictation-silent-mic');
                    void desktop.voiceOpenMicSettings();
                  },
                },
              ]
            : []),
        ],
      });
    }

    setLevels(SILENT_WAVE);
    setState('finishing');
    void host.dictationStop(s.id, false).catch(() => end(false));
  }, [end]);

  const toggle = useCallback(() => {
    if (state === 'idle') void start();
    else if (state === 'listening') finish();
    else end(true);
  }, [state, start, finish, end]);

  useEffect(() => () => end(true), [end]);

  const cancel = useCallback(() => end(true), [end]);

  /** `levels`: the mic's loudness over the last second, oldest first, for a waveform. */
  return {state, levels, toggle, cancel};
}
