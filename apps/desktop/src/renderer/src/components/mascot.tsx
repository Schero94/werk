/**
 * Rokura's mascot and logo: a round little white spirit with soft ears, made of
 * a few simple shapes so it reads the same as a 16px icon or a large illustration.
 * The static artwork is also kept in `assets/logo.svg`; keep the two in sync.
 */
import {type CSSProperties, useState} from 'react';

const BODY = '#ffffff';
const SHADE = '#e9e4f2';
const BLUSH = '#cbb6ff';
const INK = '#2b2622';
/** A soft, warm outline instead of a hard black one. */
const OUTLINE = '#8a8094';

/** Round body; the ears are drawn on top of its head so they can move on their own. */
const BODY_PATH =
  'M19.5 19 C22 16.4 25 14.9 28.3 14.4 Q32 13.4 35.7 14.4 C39 14.9 42 16.4 44.5 19 C53 25 56 34 56 43 C56 54 46 59 32 59 C18 59 8 54 8 43 C8 34 11 25 19 19 Z';

/**
 * The two soft ear nubs. Open paths: only the outer curve is stroked, and the fill's implicit
 * closing chord sits inside the head, so at rest they join the body seamlessly.
 */
const EARS = [
  {
    d: 'M19.5 19 C15.5 15.5 13.5 10 16.2 7.4 C19 4.8 24.6 9.4 28.3 14.4',
    pivot: '24px 17px',
    direction: -1,
    inner: {cx: 19.4, angle: -38},
  },
  {
    d: 'M35.7 14.4 C39.4 9.4 45 4.8 47.8 7.4 C50.5 10 48.5 15.5 44.5 19',
    pivot: '40px 17px',
    direction: 1,
    inner: {cx: 44.6, angle: 38},
  },
] as const;

/**
 * The mascot's moods. Only the eyes, brows and mouth change, so it's always recognisably the same character.
 * - default: the everyday face.
 * - sleepy: closed eyes, for quiet, empty places.
 * - worried: raised brows and a small frown, for errors.
 * - thinking: eyes glancing up and around, for while the agent works.
 */
export type MascotExpression = 'default' | 'sleepy' | 'worried' | 'thinking';

const FACE_STROKE = {
  fill: 'none',
  stroke: INK,
  strokeWidth: 1.4,
  strokeLinecap: 'round',
} as const;

function OpenEyes({animated}: {animated: boolean}) {
  return (
    <g
      className={
        animated ? 'animate-[mascot-blink_5s_ease-in-out_infinite]' : undefined
      }
      style={{transformOrigin: '32px 35px', transformBox: 'view-box'}}
    >
      <g data-eye="left">
        <ellipse cx="25" cy="35" rx="2.4" ry="3" fill={INK} />
        <circle cx="25.8" cy="34" r="0.9" fill={BODY} />
      </g>
      <g data-eye="right">
        <ellipse cx="39" cy="35" rx="2.4" ry="3" fill={INK} />
        <circle cx="39.8" cy="34" r="0.9" fill={BODY} />
      </g>
    </g>
  );
}

function Face({
  expression,
  animated,
}: {
  expression: MascotExpression;
  animated: boolean;
}) {
  switch (expression) {
    case 'sleepy':
      return (
        <>
          {/* Closed eyes, curving down, and a relaxed little smile */}
          <path
            data-eye="left"
            d="M22.5 35 Q25 37.2 27.5 35"
            {...FACE_STROKE}
            strokeWidth={1.6}
          />
          <path
            data-eye="right"
            d="M36.5 35 Q39 37.2 41.5 35"
            {...FACE_STROKE}
            strokeWidth={1.6}
          />
          <path data-mouth="" d="M30.6 40 Q32 41.3 33.4 40" {...FACE_STROKE} />
        </>
      );
    case 'thinking':
      return (
        <>
          {/* Eyes looking up and to the side, drifting slowly as if mulling it over */}
          <g
            className={
              animated
                ? 'animate-[mascot-glance_3s_ease-in-out_infinite]'
                : undefined
            }
            transform="translate(1.4 -1.2)"
          >
            <OpenEyes animated={animated} />
          </g>
          {/* A small, slightly lopsided "hmm" mouth */}
          <path data-mouth="" d="M30.6 40.6 L33.6 40" {...FACE_STROKE} />
        </>
      );
    case 'worried':
      return (
        <>
          <OpenEyes animated={animated} />
          {/* Brows lifting towards the middle, and a small frown */}
          <path d="M21.8 30 L27 28.6 M37 28.6 L42.2 30" {...FACE_STROKE} />
          <path data-mouth="" d="M30.4 41 Q32 39.6 33.6 41" {...FACE_STROKE} />
        </>
      );
    default:
      return (
        <>
          <OpenEyes animated={animated} />
          {/* Tiny gentle smile */}
          <path data-mouth="" d="M30 39.5 Q32 41.5 34 39.5" {...FACE_STROKE} />
        </>
      );
  }
}

/**
 * A one-shot animation: `count` goes up on every trigger, which remounts the shapes so it restarts
 * even mid-way; `playing` turns off when it ends, so remounting for another reason doesn't replay it.
 */
export interface Playback {
  count: number;
  playing: boolean;
}

/** A cheek poke: the side of the face that scrunches up. */
interface Scrunch extends Playback {
  side: 'left' | 'right';
}

const IDLE: Playback = {count: 0, playing: false};
const IDLE_SCRUNCH: Scrunch = {...IDLE, side: 'left'};
const play = <P extends Playback>(p: P): P => ({
  ...p,
  count: p.count + 1,
  playing: true,
});

const stop = <P extends Playback>(p: P): P =>
  p.playing ? {...p, playing: false} : p;

function MascotArt({
  animated = false,
  expression = 'default',
  wiggle = IDLE,
  scrunch = IDLE_SCRUNCH,
  cheeks = false,
}: {
  animated?: boolean;
  expression?: MascotExpression;
  /** The ear wiggle, played on a click. */
  wiggle?: Playback;
  /** One side of the face scrunching up, played on a poke at that cheek. */
  scrunch?: Scrunch;
  /** Draws invisible `[data-cheek]` hit areas, so a click can tell a cheek poke from the rest. */
  cheeks?: boolean;
}) {
  return (
    <>
      <path
        d={BODY_PATH}
        fill={BODY}
        stroke={OUTLINE}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {EARS.map(ear => (
        // Keyed by the count so a new click restarts the animation even mid-wiggle.
        <g
          key={`${ear.direction}-${wiggle.count}`}
          className={
            wiggle.playing
              ? 'animate-[mascot-ear-wiggle_650ms_ease-in-out]'
              : undefined
          }
          style={
            {
              transformOrigin: ear.pivot,
              transformBox: 'view-box',
              '--ear-dir': ear.direction,
            } as CSSProperties
          }
        >
          <path
            d={ear.d}
            fill={BODY}
            stroke={OUTLINE}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {/* Inner ear */}
          <ellipse
            cx={ear.inner.cx}
            cy="11.6"
            rx="1.9"
            ry="3"
            transform={`rotate(${ear.inner.angle} ${ear.inner.cx} 11.6)`}
            fill={BLUSH}
            opacity="0.55"
          />
        </g>
      ))}
      {/* Soft shading along the lower right */}
      <path d="M52 39 C54 47 51 54 41 56 C48.5 51 51 46 52 39 Z" fill={SHADE} />
      {/* Keyed by the count so a new poke restarts the scrunch even mid-way; the eye and mouth
          animations come from the `mascot-scrunch-*` rules in theme.css. */}
      <g
        key={scrunch.count}
        className={
          scrunch.playing ? `mascot-scrunch-${scrunch.side}` : undefined
        }
      >
        <Face expression={expression} animated={animated} />
      </g>
      {/* Invisible hit areas over the cheeks, beside the eyes; Mascot's click handler looks for them. */}
      {cheeks &&
        CHEEKS.map(({side, cx}) => (
          <ellipse
            key={side}
            data-cheek={side}
            cx={cx}
            cy="40"
            rx="7"
            ry="6"
            fill="transparent"
          />
        ))}
    </>
  );
}

const CHEEKS = [
  {side: 'left', cx: 16},
  {side: 'right', cx: 48},
] as const;

export function Mascot({
  size = 56,
  animated = true,
  expression = 'default',
  className = '',
}: {
  size?: number;
  animated?: boolean;
  expression?: MascotExpression;
  className?: string;
}) {
  // A click on the mascot wiggles its ears; a poke on a cheek scrunches up that side of the face instead.
  const [wiggle, setWiggle] = useState(IDLE);
  const [scrunch, setScrunch] = useState(IDLE_SCRUNCH);

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      onClick={event => {
        const side = (event.target as Element).getAttribute('data-cheek');
        if (side === 'left' || side === 'right')
          setScrunch(p => ({...play(p), side}));
        else setWiggle(play);
      }}
      onAnimationEnd={event => {
        if (event.animationName === 'mascot-ear-wiggle') setWiggle(stop);
        if (event.animationName === 'mascot-squint') setScrunch(stop);
      }}
      className={`mascot ${animated ? 'animate-[mascot-float_3.6s_ease-in-out_infinite]' : ''} ${className}`}
    >
      <MascotArt
        animated={animated}
        expression={expression}
        wiggle={wiggle}
        scrunch={scrunch}
        cheeks
      />
    </svg>
  );
}
