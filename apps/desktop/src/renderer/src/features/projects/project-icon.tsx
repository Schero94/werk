import type {ProjectGlyphId} from '@n8n-loop/protocol/host-api/project-icons';
import {
  MAX_PROJECT_IMAGE_CHARS,
  PROJECT_COLORS,
  type ProjectColor,
  type ProjectIcon,
} from '@n8n-loop/protocol/host-api/types';
import {
  Anchor,
  BookOpen,
  Bot,
  Box,
  Brain,
  Briefcase,
  Bug,
  Camera,
  Cloud,
  Code,
  Compass,
  Cpu,
  Database,
  Feather,
  Flame,
  FlaskConical,
  Gamepad2,
  Gem,
  Globe,
  Heart,
  LayoutDashboard,
  Leaf,
  Lock,
  type LucideIcon,
  Music,
  Package,
  Palette,
  PenTool,
  Puzzle,
  Rocket,
  Search as SearchIcon,
  Server,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Star,
  Target,
  Terminal,
  Upload as UploadIcon,
  Users,
  Wrench,
  Zap,
} from 'lucide-react';
import {useRef, useState} from 'react';

import {StackIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {cn} from '@/lib/utils';

/** Fixed hues, like Linear's, so a project keeps its color across themes. */
const COLOR_HEX: Record<ProjectColor, string> = {
  red: '#d9534f',
  orange: '#e0803a',
  yellow: '#d4a72c',
  lime: '#8fb43a',
  green: '#3fa36b',
  mint: '#5cc8a8',
  teal: '#1f9fb5',
  sky: '#4aa3e8',
  blue: '#5e6ad2',
  navy: '#34489a',
  purple: '#9b6ddb',
  pink: '#d6559b',
  /** The soft pink of the Rokura bunny's tile. */
  blush: '#f2a0b4',
  brown: '#9a6a45',
  gray: '#8a8f98',
  white: '#ffffff',
};

/** Colors too pale for white on top: a tile of one gets a dark glyph, and white also gets an outline. */
const LIGHT_COLORS = new Set<ProjectColor>(['blush', 'white']);
/** Dark glyph on a pale tile; the outline keeps a white tile or swatch visible on light surfaces. */
const ON_LIGHT = '#2b2622';
const HAIRLINE = 'inset 0 0 0 1px rgb(0 0 0 / 0.14)';

/** The icon set to pick from, one drawing per id the protocol lists. */
const GLYPHS: Record<ProjectGlyphId, LucideIcon | typeof StackIcon> = {
  stack: StackIcon,
  box: Box,
  package: Package,
  rocket: Rocket,
  code: Code,
  terminal: Terminal,
  globe: Globe,
  server: Server,
  database: Database,
  cloud: Cloud,
  cpu: Cpu,
  smartphone: Smartphone,
  layout: LayoutDashboard,
  bot: Bot,
  brain: Brain,
  sparkles: Sparkles,
  zap: Zap,
  bug: Bug,
  wrench: Wrench,
  puzzle: Puzzle,
  flask: FlaskConical,
  book: BookOpen,
  pen: PenTool,
  palette: Palette,
  camera: Camera,
  music: Music,
  gamepad: Gamepad2,
  cart: ShoppingCart,
  briefcase: Briefcase,
  users: Users,
  target: Target,
  compass: Compass,
  anchor: Anchor,
  lock: Lock,
  heart: Heart,
  star: Star,
  flame: Flame,
  leaf: Leaf,
  feather: Feather,
  gem: Gem,
};

const colorOf = (color: string | undefined) =>
  COLOR_HEX[color as ProjectColor] ?? COLOR_HEX.gray;

/** How much of a background tile the icon inside it fills. */
const TILE_INSET = 0.72;

/**
 * A project's icon: its picked glyph or emoji in its color, or the muted stack icon when none was picked.
 * With `background`, it sits on a rounded tile of its color instead, the glyph drawn in white (dark on pale tiles).
 * `className` styles only the default icon, e.g. to brighten it for the active project.
 */
export function ProjectGlyph({
  icon,
  size = 14,
  className,
}: {
  icon: ProjectIcon | undefined;
  size?: number;
  className?: string;
}) {
  if (!icon)
    return <StackIcon size={size} className={cn('shrink-0', className)} />;
  if (icon.background)
    return (
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center"
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.25,
          backgroundColor: colorOf(icon.color),
          boxShadow: icon.color === 'white' ? HAIRLINE : undefined,
        }}
      >
        <GlyphMark icon={icon} size={Math.round(size * TILE_INSET)} onTile />
      </span>
    );

  return <GlyphMark icon={icon} size={size} />;
}

/**
 * A project's icon on a soft tile tinted with its color, for the app rail and the project column's header. An uploaded
 * image fills the tile instead; a project with no icon gets the muted stack on a grey tint.
 */
export function ProjectTile({
  icon,
  size = 26,
  className,
}: {
  icon: ProjectIcon | undefined;
  size?: number;
  className?: string;
}) {
  const color = colorOf(icon?.color);
  const style = {
    width: size,
    height: size,
    borderRadius: Math.round(size * 0.27),
  };

  if (icon?.image)
    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 overflow-hidden', className)}
        style={style}
      >
        <img
          src={icon.image}
          alt=""
          draggable={false}
          className="size-full object-cover"
        />
      </span>
    );

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center',
        className,
      )}
      style={{
        ...style,
        backgroundColor: `color-mix(in srgb, ${color} 17%, transparent)`,
        color,
      }}
    >
      {icon ? (
        <GlyphMark icon={icon} size={Math.round(size * 0.58)} />
      ) : (
        <StackIcon size={Math.round(size * 0.58)} className="shrink-0" />
      )}
    </span>
  );
}

/** The image, glyph or emoji alone; on a tile, glyphs contrast with the tile so they read on the color. */
function GlyphMark({
  icon,
  size,
  onTile = false,
}: {
  icon: ProjectIcon;
  size: number;
  onTile?: boolean;
}) {
  if (icon.image)
    return (
      <img
        src={icon.image}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="shrink-0 rounded-[3px] object-contain"
        style={{width: size, height: size}}
      />
    );
  // An emoji is not in the set.
  const Glyph = (GLYPHS as Partial<Record<string, LucideIcon>>)[icon.glyph];
  if (Glyph)
    return (
      <Glyph
        size={size}
        strokeWidth={onTile ? 2.25 : 2}
        className="shrink-0"
        style={{
          color: !onTile
            ? colorOf(icon.color)
            : LIGHT_COLORS.has(icon.color)
              ? ON_LIGHT
              : '#ffffff',
        }}
      />
    );

  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center leading-none"
      style={{width: size, height: size, fontSize: size * 0.95}}
    >
      {icon.glyph}
    </span>
  );
}

/** The first emoji in what was typed, or null when there is none. */
function firstEmoji(text: string): string | null {
  for (const {segment} of new Intl.Segmenter(undefined, {
    granularity: 'grapheme',
  }).segment(text)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment))
      return segment;
  }

  return null;
}

/** Largest side, in pixels, an uploaded raster image is scaled down to; icons are shown at 14 to 16px. */
const RASTER_SIZE = 64;

const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
];

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * An uploaded file as a small data URL: SVGs as they are, other images scaled down to a PNG.
 * SVGs are only ever shown through <img>, where their scripts don't run.
 */
async function iconImage(file: File): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type))
    throw new Error('Use a PNG, JPEG, WebP, GIF or SVG.');

  if (file.type === 'image/svg+xml') {
    const url = await readAsDataUrl(file);
    if (url.length > MAX_PROJECT_IMAGE_CHARS)
      throw new Error('That SVG is too large; keep it under 150 KB.');

    return url;
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(
    1,
    RASTER_SIZE / Math.max(bitmap.width, bitmap.height),
  );

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error("Couldn't read that image.");
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  return canvas.toDataURL('image/png');
}

/** A button showing the project's icon that opens a Linear-style picker: a color, then an icon or an emoji. */
export function ProjectIconPicker({
  value,
  onChange,
}: {
  value: ProjectIcon | null;
  /** Null goes back to the default icon. */
  onChange: (icon: ProjectIcon | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const color: ProjectColor = value?.color ?? 'gray';
  const background = value?.background ?? false;
  const needle = query.trim().toLowerCase();
  const glyphs = Object.entries(GLYPHS).filter(([id]) =>
    id.toLowerCase().includes(needle),
  );

  const setBackground = (on: boolean) =>
    onChange({
      ...value,
      glyph: value?.glyph ?? 'stack',
      color,
      background: on,
    });

  return (
    <Popover>
      {/* Outside the popup, so a pick still lands if the popup closes while the file dialog is open. */}
      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setUploadError(null);
          iconImage(file)
            .then(image =>
              onChange({
                glyph: value?.glyph ?? 'stack',
                color,
                image,
                background,
              }),
            )
            .catch((err: Error) => setUploadError(err.message));
        }}
      />
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon"
            title="Change icon"
            aria-label="Change workspace icon"
            className="text-muted-ink"
          />
        }
      >
        <ProjectGlyph icon={value ?? undefined} size={16} />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        className="w-[340px] gap-0 p-0"
      >
        <div className="relative px-4 pt-4 pb-3">
          <SearchIcon
            size={14}
            className="pointer-events-none absolute top-1/2 left-6.5 mt-0.5 -translate-y-1/2 text-muted-ink"
          />
          <Input
            autoFocus
            value={query}
            placeholder="Search icons or paste an emoji"
            aria-label="Search icons or paste an emoji"
            className="h-8 pl-7.5"
            onChange={e => {
              const picked = firstEmoji(e.target.value);

              if (picked) {
                onChange({glyph: picked, color, background});
                setQuery('');

                return;
              }

              setQuery(e.target.value);
            }}
          />
        </div>

        <div className="grid grid-cols-8 justify-items-center gap-y-2.5 px-4 pb-3">
          {PROJECT_COLORS.map(c => (
            <button
              key={c}
              type="button"
              title={c[0]!.toUpperCase() + c.slice(1)}
              aria-label={`${c} color`}
              aria-pressed={color === c}
              className={cn(
                'size-5 cursor-pointer rounded-full ring-offset-2 ring-offset-popover transition-[box-shadow,scale] duration-(--duration-fast) hover:scale-110 aria-pressed:ring-[1.5px]',
                c === 'white' && 'border border-black/15',
              )}
              style={{
                backgroundColor: COLOR_HEX[c],
                ['--tw-ring-color' as string]:
                  c === 'white' ? COLOR_HEX.gray : COLOR_HEX[c],
              }}
              onClick={() =>
                onChange({...value, glyph: value?.glyph ?? 'stack', color: c})
              }
            />
          ))}
        </div>

        <div className="flex items-center justify-between px-5 pb-3">
          <span className="type-caption text-muted-ink">Style</span>
          <div
            role="radiogroup"
            aria-label="Icon style"
            className="flex gap-0.5"
          >
            {[
              {on: false, label: 'Outline'},
              {on: true, label: 'Filled'},
            ].map(opt => (
              <button
                key={opt.label}
                type="button"
                role="radio"
                aria-checked={background === opt.on}
                className={cn(
                  'flex cursor-pointer items-center gap-1.5 rounded-(--radius-sm) px-2 py-1 type-caption text-muted-ink hover:bg-floor-hover hover:text-ink aria-checked:bg-selected aria-checked:text-ink',
                )}
                onClick={() => setBackground(opt.on)}
              >
                <ProjectGlyph
                  icon={{
                    glyph: value?.glyph ?? 'stack',
                    color,
                    image: value?.image,
                    background: opt.on,
                  }}
                  size={12}
                />
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid max-h-[216px] grid-cols-8 gap-1.5 overflow-y-auto px-4 pb-3">
          {glyphs.length === 0 && (
            <p className="col-span-8 py-6 text-center type-caption text-muted-ink">
              No icons match. Paste an emoji or upload an image.
            </p>
          )}
          {glyphs.map(([id, Glyph]) => {
            const selected = !value?.image && value?.glyph === id;

            return (
              <button
                key={id}
                type="button"
                title={id}
                aria-label={`${id} icon`}
                aria-pressed={selected}
                className={cn(
                  'flex size-8 cursor-pointer items-center justify-center rounded-(--radius-sm) text-muted-ink hover:bg-floor-hover',
                  selected && 'bg-selected',
                )}
                onClick={() => onChange({glyph: id, color, background})}
              >
                <Glyph size={16} style={{color: COLOR_HEX[color]}} />
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between border-t border-hairline px-2 py-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => fileInput.current?.click()}
          >
            <UploadIcon size={13} />
            Upload image
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={value === null}
            onClick={() => onChange(null)}
          >
            Reset
          </Button>
        </div>
        {uploadError && (
          <p className="px-4 pb-3 type-caption text-error-ink">{uploadError}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
