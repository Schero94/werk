/**
 * Happy, dreamy "done" chimes: quick harp plucks into a soft, wide room. A project thread sweeps straight up an open
 * chord; a bot answers with an unhurried two-note ding-dong, like a doorbell, so the two are told apart by ear while
 * sounding like the same app. Synthesized with Web Audio, so there's no sound file to ship.
 */

/** Whose turn finished: a project's thread, or a bot's conversation. */
export type ChimeKind = 'thread' | 'bot';

/**
 * Each chime as a WAV file's blob URL, once it has been rendered; null when it couldn't be. The pages' CSP allows blob:
 * media for it.
 */
const rendered = new Map<ChimeKind, Promise<string | null>>();
let lastPlayed = 0;

/** Several threads finishing together chime once. */
const MIN_GAP_MS = 1000;

/** [frequency in Hz, start in seconds, how loud, how long it rings in seconds] */
type Note = [number, number, number, number];

const NOTES: Record<ChimeKind, Note[]> = {
  // Up an open chord: D, A, E.
  thread: [
    [587.33, 0.0, 0.5, 0.9], // D5
    [880.0, 0.07, 0.46, 1.0], // A5
    [1318.51, 0.14, 0.44, 1.6], // E6
  ],
  // A ding-dong: two notes up a fifth, unhurried: A, E.
  bot: [
    [880.0, 0.0, 0.5, 1.0], // A5
    [1318.51, 0.16, 0.46, 1.6], // E6
  ],
};

const SAMPLE_RATE = 48_000;

/** Long enough for the last note to ring out and the room's tail after it. */
const SECONDS = 4;

/**
 * Plays the chime. It's rendered once, offline, and played as a file: creating a live AudioContext asks the audio
 * device for its settings synchronously, which held the main thread for over 100ms on the first chime of each launch,
 * a visible stutter in whatever was on screen. An offline context and an audio element do their work off it.
 */
export function playChime(kind: ChimeKind = 'thread'): void {
  const now = Date.now();
  if (now - lastPlayed < MIN_GAP_MS) return;
  lastPlayed = now;

  // Sound is a nicety; never let it break anything.
  let url = rendered.get(kind);

  if (!url) {
    url = renderChime(NOTES[kind]).catch(() => null);
    rendered.set(kind, url);
  }

  void url.then(u => (u ? new Audio(u).play() : undefined)).catch(() => {});
}

/** Renders a chime of these notes and returns it as a WAV file's blob URL. */
async function renderChime(notes: Note[]): Promise<string> {
  const ctx = new OfflineAudioContext(2, SAMPLE_RATE * SECONDS, SAMPLE_RATE);
  const master = ctx.createGain();
  master.gain.value = 0.3;
  // Soften the top so the high note stays round rather than piercing.
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 5200;
  master.connect(tone).connect(ctx.destination);

  // A big, soft room so the sweep blooms and floats after the last note.
  const wet = ctx.createGain();
  wet.gain.value = 0.45;
  master.connect(wet).connect(roomReverb(ctx)).connect(ctx.destination);

  for (const [freq, at, level, ring] of notes)
    pluck(ctx, master, freq, at, level, ring);

  const audio = await ctx.startRendering();

  return URL.createObjectURL(new Blob([wav(audio)], {type: 'audio/wav'}));
}

/** A harp-like pluck: a pure fundamental and a few harmonics that fade faster, with a quick attack. */
function pluck(
  ac: BaseAudioContext,
  out: AudioNode,
  freq: number,
  at: number,
  level: number,
  ring: number,
): void {
  const partials: [number, number, number][] = [
    [1, 1, ring],
    [2, 0.35, ring * 0.45],
    [3, 0.15, ring * 0.25],
    [4, 0.06, ring * 0.12],
  ];

  for (const [ratio, gain, decay] of partials) {
    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq * ratio;
    const env = ac.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level * gain, at + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(env).connect(out);
    osc.start(at);
    osc.stop(at + decay + 0.05);
  }
}

/** A wide room: decaying stereo noise as the impulse response, with a long soft tail. */
function roomReverb(ac: BaseAudioContext): ConvolverNode {
  const seconds = 2;
  const length = Math.floor(ac.sampleRate * seconds);
  const impulse = ac.createBuffer(2, length, ac.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++)
      data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.4;
  }

  const node = ac.createConvolver();
  node.buffer = impulse;

  return node;
}

/** The audio as a 16-bit PCM WAV file, clipped to full scale as the speakers would. */
function wav(audio: AudioBuffer): ArrayBuffer {
  const channels = audio.numberOfChannels;
  const frames = audio.length;
  const bytes = frames * channels * 2;
  const view = new DataView(new ArrayBuffer(44 + bytes));

  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i));
  };

  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);

  const data = Array.from({length: channels}, (_, ch) =>
    audio.getChannelData(ch),
  );

  for (let i = 0, at = 44; i < frames; i++)
    for (let ch = 0; ch < channels; ch++, at += 2) {
      const s = Math.max(-1, Math.min(1, data[ch]![i]!));
      view.setInt16(at, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }

  return view.buffer;
}
