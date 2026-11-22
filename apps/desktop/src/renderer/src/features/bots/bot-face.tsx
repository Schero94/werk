import type {BotFace as BotFaceId} from '@n8n-loop/protocol/host-api/bots';
import {type CSSProperties, type ReactNode, useId, useState} from 'react';

import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {cn} from '@/lib/utils';

import {BOT_PALETTES, type BotMood, mix, paletteOf} from './bot-palette';

// Eyes are drawn on a 100×100 face, centred on (50, 52).
const EYE_X = [37, 63] as const;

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
  size,
  mood = 'idle',
  seed = '',
  className,
}: {
  face: BotFaceId | undefined;
  size: number;
  mood?: BotMood;
  /** Anything unique to the bot, e.g. its id: staggers its blinks from other faces'. */
  seed?: string;
  className?: string;
}) {
  // Gradient ids for url(#…), which React's ids would need escaping for.
  const id = `bf${useId().replace(/[^\w-]/g, '')}`;
  const p = paletteOf(face);
  const small = size < 28;
  const tiny = size < 20;
  const eyeColor = mix(p.deep, '#0c0b1d', 0.78);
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
      </defs>
      <circle cx="50" cy="50" r="50" fill={`url(#${id}b)`} />
      <circle cx="50" cy="50" r="50" fill={`url(#${id}s)`} />
      {!tiny && (
        <ellipse
          cx="34"
          cy="21"
          rx={small ? 15 : 17}
          ry={small ? 8 : 9}
          transform="rotate(-24 34 21)"
          fill={`url(#${id}h)`}
        />
      )}
      {!small && (
        <circle
          cx="50"
          cy="50"
          r="49.2"
          fill="none"
          stroke={`url(#${id}r)`}
          strokeWidth="1.6"
        />
      )}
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
    </svg>
  );
}

/**
 * The bot's face beside its name, opening the eight colours to pick from. The picked one smiles; a new bot without one
 * shows Graphite until the host gives it a colour.
 */
export function BotFacePicker({
  value,
  onChange,
}: {
  value: BotFaceId | undefined;
  onChange: (face: BotFaceId) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            title="Change colour"
            aria-label="Change the bot's colour"
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform duration-(--duration-fast) hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        }
      >
        <BotFace face={value} size={36} seed="picker" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        className="w-auto gap-2.5 p-3"
      >
        <span className="px-0.5 type-caption text-muted-soft">Colour</span>
        <div
          role="radiogroup"
          aria-label="Colour"
          className="grid grid-cols-4 gap-2"
        >
          {(Object.keys(BOT_PALETTES) as BotFaceId[]).map(f => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={value === f}
              title={BOT_PALETTES[f].name}
              onClick={() => {
                onChange(f);
                setOpen(false);
              }}
              className={cn(
                'flex size-11 cursor-pointer items-center justify-center rounded-full ring-offset-2 ring-offset-popover transition-[box-shadow,scale] duration-(--duration-fast) hover:scale-105',
                value === f && 'ring-[1.5px] ring-ink',
              )}
            >
              <BotFace
                face={f}
                size={36}
                mood={value === f ? 'done' : 'idle'}
                seed={f}
              />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
