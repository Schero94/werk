/**
 * A happy, dreamy "done" chime: a quick harp sweep up an open chord (D, A, E) into a soft, wide room.
 * Synthesized with Web Audio, so there's no sound file to ship.
 */

let ctx: AudioContext | null = null;
let reverb: ConvolverNode | null = null;
let lastPlayed = 0;

/** Several threads finishing together chime once. */
const MIN_GAP_MS = 1000;

/** [frequency in Hz, start in seconds, how loud, how long it rings in seconds] */
const NOTES: [number, number, number, number][] = [
  [587.33, 0.0, 0.5, 0.9], // D5
  [880.0, 0.07, 0.46, 1.0], // A5
  [1318.51, 0.14, 0.44, 1.6], // E6
];

export function playChime(): void {
  const now = Date.now();
  if (now - lastPlayed < MIN_GAP_MS) return;
  lastPlayed = now;

  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.02;

    const master = ctx.createGain();
    master.gain.value = 0.3;
    // Soften the top so the high note stays round rather than piercing.
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 5200;
    master.connect(tone).connect(ctx.destination);

    // A big, soft room so the sweep blooms and floats after the last note.
    reverb ??= roomReverb(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.45;
    master.connect(wet).connect(reverb).connect(ctx.destination);

    for (const [freq, at, level, ring] of NOTES)
      pluck(ctx, master, freq, t0 + at, level, ring);
  } catch {
    // Sound is a nicety; never let it break anything.
  }
}

/** A harp-like pluck: a pure fundamental and a few harmonics that fade faster, with a quick attack. */
function pluck(
  ac: AudioContext,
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
function roomReverb(ac: AudioContext): ConvolverNode {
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
