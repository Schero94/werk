/**
 * A short, gentle "done" chime in the spirit of a Ghibli music box: one high celesta note, then a low one.
 * Synthesized with Web Audio, so there's no sound file to ship.
 */

let ctx: AudioContext | null = null;
let reverb: ConvolverNode | null = null;
let lastPlayed = 0;

/** Several threads finishing together chime once. */
const MIN_GAP_MS = 1000;

/** [frequency in Hz, start in seconds, how loud, how long it rings in seconds] */
const NOTES: [number, number, number, number][] = [
  [1318.51, 0.0, 0.45, 0.45], // E6
  [659.25, 0.15, 0.5, 0.7], // E5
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

    // A touch of room so the notes bloom instead of stopping dead.
    reverb ??= roomReverb(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.2;
    master.connect(wet).connect(reverb).connect(ctx.destination);

    for (const [freq, at, level, ring] of NOTES)
      bell(ctx, master, freq, t0 + at, level, ring);
  } catch {
    // Sound is a nicety; never let it break anything.
  }
}

/** A celesta-like tone: a pure fundamental, a quieter octave, and a brief bright tine on the attack. */
function bell(
  ac: AudioContext,
  out: AudioNode,
  freq: number,
  at: number,
  level: number,
  ring: number,
): void {
  const partials: [number, number, number][] = [
    [1, 1, ring],
    [2, 0.25, ring * 0.5],
    [4.2, 0.06, 0.08],
  ];

  for (const [ratio, gain, decay] of partials) {
    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq * ratio;
    const env = ac.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level * gain, at + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(env).connect(out);
    osc.start(at);
    osc.stop(at + decay + 0.05);
  }
}

/** A small room: decaying stereo noise as the impulse response, kept short so the chime stays brief. */
function roomReverb(ac: AudioContext): ConvolverNode {
  const seconds = 0.7;
  const length = Math.floor(ac.sampleRate * seconds);
  const impulse = ac.createBuffer(2, length, ac.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++)
      data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
  }

  const node = ac.createConvolver();
  node.buffer = impulse;

  return node;
}
