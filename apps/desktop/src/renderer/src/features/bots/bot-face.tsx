import {
  BOT_SHAPES,
  type BotFace as BotFaceId,
  type BotShape,
} from '@n8n-loop/protocol/host-api/bots';
import {type CSSProperties, type ReactNode, useId, useState} from 'react';

import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {cn} from '@/lib/utils';

import {BOT_PALETTES, type BotMood, mix, paletteOf} from './bot-palette';

// Eyes are drawn on a 100×100 face, centred on (50, 52); a shape moves them by its `eyeDy`.
const EYE_X = [37, 63] as const;

/** A puffy cloud: semicircle bumps around a circle, one at the top. */
function puffPath(bumps: number, radius: number): string {
  const at = (deg: number) => {
    const a = (deg * Math.PI) / 180;

    return [50 + radius * Math.cos(a), 50 + radius * Math.sin(a)] as const;
  };

  const step = 360 / bumps;
  const r = radius * Math.sin(Math.PI / bumps);
  const start = at(-90 - step / 2);
  let d = `M${start[0].toFixed(2)} ${start[1].toFixed(2)}`;

  for (let i = 1; i <= bumps; i++) {
    const [x, y] = at(-90 - step / 2 + i * step);
    d += ` A${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`;
  }

  return `${d}Z`;
}

/**
 * Each shape's outline on the 100×100 face, how far its eyes sit below the middle, and where its highlight catches the
 * light.
 */
const SHAPES: Record<
  BotShape,
  {name: string; d: string; eyeDy: number; glint: [number, number]}
> = {
  orb: {
    name: 'Orb',
    d: 'M50 0A50 50 0 1 1 50 100A50 50 0 1 1 50 0Z',
    eyeDy: 0,
    glint: [34, 21],
  },
  cushion: {
    name: 'Cushion',
    d: 'M50 3C86 3 97 14 97 50C97 86 86 97 50 97C14 97 3 86 3 50C3 14 14 3 50 3Z',
    eyeDy: 0,
    glint: [30, 20],
  },
  drop: {
    name: 'Drop',
    d: 'M50 1C60 20 90 38 90 62C90 84 72 99 50 99C28 99 10 84 10 62C10 38 40 20 50 1Z',
    eyeDy: 10,
    glint: [34, 42],
  },
  puff: {name: 'Puff', d: puffPath(9, 37), eyeDy: 1, glint: [34, 24]},
  kitty: {
    name: 'Kitty',
    d: 'M10 58C10 42 14 32 19 26L17 9C16.5 4 20 2.5 24 5L40 17C46 15.5 54 15.5 60 17L76 5C80 2.5 83.5 4 83 9L81 26C86 32 90 42 90 58C90 82 73 97 50 97C27 97 10 82 10 58Z',
    eyeDy: 8,
    glint: [32, 38],
  },
  ghost: {
    name: 'Ghost',
    d: 'M50 3C76 3 91 21 91 46V86Q91 97 82 94Q76 91 70 95.5Q63 100 57 95Q50 90.5 43 95Q37 100 30 95.5Q24 91 18 94Q9 97 9 86V46C9 21 24 3 50 3Z',
    eyeDy: -3,
    glint: [32, 20],
  },
};

function Pill({cx, cy, w, h}: {cx: number; cy: number; w: number; h: number}) {
  return <rect x={cx - w / 2} y={cy - h / 2} width={w} height={h} rx={w / 2} />;
}

function Glint({cx, cy}: {cx: number; cy: number}) {
  return <circle cx={cx} cy={cy} r={1.9} fill="#fff" opacity={0.9} />;
}

interface Eyes {
  eyes: ReactNode;
  move?: 'blink' | 'glance' | 'bob' | 'breathe';
  blush?: boolean;
}

/** The eyes for a mood; `bold` for small faces, `glints` where they'd be seen. */
function eyesFor(mood: BotMood, bold: boolean, glints: boolean): Eyes {
  const pills = (
    cy: number,
    w: number,
    h: number,
    glintDx: number,
    glintDy: number,
  ) =>
    EYE_X.map(x => (
      <g key={x}>
        <Pill cx={x} cy={cy} w={w} h={h} />
        {glints && <Glint cx={x + glintDx} cy={cy - h / 2 + glintDy} />}
      </g>
    ));

  switch (mood) {
    case 'working': {
      const [w, h] = bold ? [11, 15] : [9.5, 13.5];

      return {eyes: pills(51, w, h, 1.8, 3.6), move: 'glance'};
    }

    case 'waiting': {
      const [w, h] = bold ? [12.5, 18] : [11, 17];

      return {eyes: pills(49, w, h, 2.2, 4.4), move: 'bob'};
    }

    case 'done':
      return {
        eyes: EYE_X.map(x => (
          <path
            key={x}
            d={`M${x - 7} 55 Q${x} ${bold ? 43 : 45} ${x + 7} 55`}
            fill="none"
            strokeWidth={bold ? 6.5 : 5.5}
            strokeLinecap="round"
          />
        )),
        blush: true,
      };
    case 'asleep':
      return {
        eyes: EYE_X.map(x => (
          <path
            key={x}
            d={`M${x - 7} 51 Q${x} ${bold ? 60 : 58} ${x + 7} 51`}
            fill="none"
            strokeWidth={bold ? 6 : 5}
            strokeLinecap="round"
          />
        )),
        move: 'breathe',
      };

    case 'stuck': {
      // The tops of the eyes slope up toward the middle; round joins soften the corners.
      const [w, h] = bold ? [11, 16] : [9.5, 15];
      const r = w / 2;
      const top = 52 - h / 2;
      const bottom = 52 + h / 2;

      return {
        eyes: EYE_X.map((x, i) => {
          const inner = i === 0 ? x + r : x - r;
          const outer = i === 0 ? x - r : x + r;

          return (
            <g key={x}>
              <path
                d={`M${outer} ${top + 5} L${inner} ${top} L${inner} ${bottom - r} A${r} ${r} 0 0 ${i === 0 ? 1 : 0} ${outer} ${bottom - r}Z`}
                strokeWidth={2.4}
                strokeLinejoin="round"
              />
              {glints && <Glint cx={x + 1.6} cy={top + 7} />}
            </g>
          );
        }),
      };
    }

    default: {
      const [w, h] = bold ? [11, 17] : [9.5, 15];

      return {eyes: pills(52, w, h, 1.8, 4), move: 'blink'};
    }
  }
}

/** A number from a string, so each bot blinks at its own moment. */
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;

  return Math.abs(h);
}

/**
 * A bot's face: a softly lit orb in its colours, with eyes whose expression says what it's doing. Detail follows size:
 * under 28px the eyes go bolder and lose their glints and the orb its rim, under 20px its highlight too, so a 16px face
 * still reads as a face.
 */
export function BotFace({
  face,
  shape,
  size,
  mood = 'idle',
  seed = '',
  className,
}: {
  face: BotFaceId | undefined;
  /** Absent draws an orb. */
  shape?: BotShape | undefined;
  size: number;
  mood?: BotMood;
  /** Anything unique to the bot, e.g. its id: staggers its blinks from other faces'. */
  seed?: string;
  className?: string;
}) {
  // Gradient ids for url(#…), which React's ids would need escaping for.
  const id = `bf${useId().replace(/[^\w-]/g, '')}`;
  const p = paletteOf(face);
  const s = SHAPES[shape ?? 'orb'] ?? SHAPES.orb;
  const small = size < 28;
  const tiny = size < 20;
  const eyeColor = p.eyes ?? mix(p.deep, '#0c0b1d', 0.78);
  const m = eyesFor(mood, small, size >= 40);
  const style = {
    '--blink-delay': `${((hash(seed) % 500) / 100).toFixed(2)}s`,
  } as CSSProperties;

  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={className}
      style={{...style, flexShrink: 0, overflow: 'visible'}}
    >
      <defs>
        <radialGradient id={`${id}b`} cx="36%" cy="28%" r="82%">
          <stop offset="0" stopColor={p.light} />
          <stop offset=".5" stopColor={p.mid} />
          <stop offset="1" stopColor={p.deep} />
        </radialGradient>
        <radialGradient id={`${id}s`} cx="62%" cy="108%" r="62%">
          <stop
            offset="0"
            stopColor={mix(p.deep, '#000000', 0.25)}
            stopOpacity=".55"
          />
          <stop offset="1" stopColor={p.deep} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}h`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#fff" stopOpacity=".7" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}r`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".45" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <path d={s.d} />
        </clipPath>
      </defs>
      <path d={s.d} fill={`url(#${id}b)`} />
      <path d={s.d} fill={`url(#${id}s)`} />
      {!tiny && (
        <ellipse
          cx={s.glint[0]}
          cy={s.glint[1]}
          rx={small ? 15 : 17}
          ry={small ? 8 : 9}
          transform={`rotate(-24 ${s.glint[0]} ${s.glint[1]})`}
          fill={`url(#${id}h)`}
        />
      )}
      {/* The rim: the outline stroked twice as wide and clipped to the inside. */}
      {!small && (
        <path
          d={s.d}
          fill="none"
          stroke={`url(#${id}r)`}
          strokeWidth="3.2"
          clipPath={`url(#${id}c)`}
        />
      )}
      <g transform={s.eyeDy ? `translate(0 ${s.eyeDy})` : undefined}>
        {m.blush &&
          EYE_X.map(x => (
            <ellipse
              key={x}
              cx={x + (x < 50 ? -6 : 6)}
              cy="66"
              rx="7.5"
              ry="4.2"
              fill={mix(p.deep, '#ff4f7a', 0.55)}
              opacity=".38"
            />
          ))}
        <g
          className="bot-eyes"
          data-move={m.move}
          fill={eyeColor}
          stroke={eyeColor}
          strokeWidth={0}
        >
          {m.eyes}
        </g>
      </g>
    </svg>
  );
}

function Choice({
  picked,
  title,
  onPick,
  children,
}: {
  picked: boolean;
  title: string;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={picked}
      title={title}
      onClick={onPick}
      className={cn(
        'flex size-11 cursor-pointer items-center justify-center rounded-full ring-offset-2 ring-offset-popover transition-[box-shadow,scale] duration-(--duration-fast) hover:scale-105',
        picked && 'ring-[1.5px] ring-ink',
      )}
    >
      {children}
    </button>
  );
}

/**
 * The bot's face beside its name, opening its shapes and colours to pick from, each drawn in the other one picked. The
 * picked ones smile; a new bot without a colour shows Graphite until the host gives it one.
 */
export function BotFacePicker({
  face,
  shape,
  onChange,
}: {
  face: BotFaceId | undefined;
  shape: BotShape | undefined;
  onChange: (look: {face?: BotFaceId; shape?: BotShape}) => void;
}) {
  const [open, setOpen] = useState(false);
  const shown = shape ?? 'orb';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            title="Change look"
            aria-label="Change the bot's shape and colour"
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform duration-(--duration-fast) hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        }
      >
        <BotFace face={face} shape={shape} size={36} seed="picker" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        className="w-auto gap-2.5 p-3"
      >
        <span className="px-0.5 type-caption text-muted-soft">Shape</span>
        <div
          role="radiogroup"
          aria-label="Shape"
          className="grid grid-cols-8 gap-2"
        >
          {BOT_SHAPES.map(s => (
            <Choice
              key={s}
              picked={shown === s}
              title={SHAPES[s].name}
              onPick={() => onChange({shape: s})}
            >
              <BotFace
                face={face}
                shape={s}
                size={36}
                mood={shown === s ? 'done' : 'idle'}
                seed={s}
              />
            </Choice>
          ))}
        </div>
        <span className="mt-1 px-0.5 type-caption text-muted-soft">Colour</span>
        <div
          role="radiogroup"
          aria-label="Colour"
          className="grid grid-cols-8 gap-2"
        >
          {(Object.keys(BOT_PALETTES) as BotFaceId[]).map(f => (
            <Choice
              key={f}
              picked={face === f}
              title={BOT_PALETTES[f].name}
              onPick={() => onChange({face: f})}
            >
              <BotFace
                face={f}
                shape={shape}
                size={36}
                mood={face === f ? 'done' : 'idle'}
                seed={f}
              />
            </Choice>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
