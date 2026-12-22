import {useEffect, useState} from 'react';

import {readMigratedStorage, useStoredState} from '../../app/use-stored-state';

/** The mic that dictation and voice control record from. Kept per device: input ids differ between Macs. */
const MIC_KEY = 'n8n-werk:mic';

const isMicId = (v: unknown): v is string | null =>
  v === null || typeof v === 'string';

/** The saved mic (null = system default), for Settings and the mic button's right-click menu. */
export const useMicChoice = () =>
  useStoredState<string | null>(MIC_KEY, null, isMicId);

/** The audio inputs, kept current as devices come and go. Labels are empty until the app has mic permission. */
export function useMics(): MediaDeviceInfo[] {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    const read = () =>
      void navigator.mediaDevices
        .enumerateDevices()
        .then(all =>
          setMics(
            all.filter(
              d =>
                d.kind === 'audioinput' &&
                d.deviceId &&
                d.deviceId !== 'default',
            ),
          ),
        );

    read();
    navigator.mediaDevices.addEventListener('devicechange', read);

    return () =>
      navigator.mediaDevices.removeEventListener('devicechange', read);
  }, []);

  return mics;
}

const VOICE_AUDIO: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/**
 * Opens the saved mic, or the system default when none is saved or it's no longer connected. The saved one is required
 * (`exact`): as a mere preference, Chromium can open the default instead.
 */
export async function openMic(): Promise<MediaStream> {
  const id = savedMicId();

  if (id) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {...VOICE_AUDIO, deviceId: {exact: id}},
      });
    } catch (err) {
      const gone =
        err instanceof DOMException &&
        (err.name === 'OverconstrainedError' || err.name === 'NotFoundError');

      if (!gone) throw err;
    }
  }

  return navigator.mediaDevices.getUserMedia({audio: VOICE_AUDIO});
}

function savedMicId(): string | undefined {
  try {
    const id: unknown = JSON.parse(readMigratedStorage(MIC_KEY) ?? 'null');

    return typeof id === 'string' ? id : undefined;
  } catch {
    return undefined;
  }
}
