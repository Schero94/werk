import { MAX_PROJECT_IMAGE_CHARS, PROJECT_COLORS, type ProjectColor, type ProjectIcon } from "@shared/types";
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
} from "lucide-react";
import { useRef, useState } from "react";
import { StackIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** Fixed hues, like Linear's, so a project keeps its color across themes. */
const COLOR_HEX: Record<ProjectColor, string> = {
  gray: "#8a8f98",
  blue: "#5e6ad2",
  purple: "#9b6ddb",
  pink: "#d6559b",
  red: "#d9534f",
  orange: "#e0803a",
  yellow: "#d4a72c",
  green: "#3fa36b",
  teal: "#1f9fb5",
};

/** The icon set to pick from; ids are stored, so never rename one. */
const GLYPHS: Record<string, LucideIcon | typeof StackIcon> = {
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

const colorOf = (color: string | undefined) => COLOR_HEX[color as ProjectColor] ?? COLOR_HEX.gray;

/**
 * A project's icon: its picked glyph or emoji in its color, or the muted stack icon when none was picked.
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
  if (!icon) return <StackIcon size={size} className={cn("shrink-0", className)} />;
  if (icon.image)
    return (
      <img
        src={icon.image}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="shrink-0 rounded-[3px] object-contain"
        style={{ width: size, height: size }}
      />
    );
  const Glyph = GLYPHS[icon.glyph];
  if (Glyph) return <Glyph size={size} strokeWidth={2} className="shrink-0" style={{ color: colorOf(icon.color) }} />;
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center leading-none"
      style={{ width: size, height: size, fontSize: size * 0.95 }}
    >
      {icon.glyph}
    </span>
  );
}

/** The first emoji in what was typed, or null when there is none. */
function firstEmoji(text: string): string | null {
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) return segment;
  }
  return null;
}

/** Largest side, in pixels, an uploaded raster image is scaled down to; icons are shown at 14 to 16px. */
const RASTER_SIZE = 64;

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];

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
  if (!IMAGE_TYPES.includes(file.type)) throw new Error("Use a PNG, JPEG, WebP, GIF or SVG.");
  if (file.type === "image/svg+xml") {
    const url = await readAsDataUrl(file);
    if (url.length > MAX_PROJECT_IMAGE_CHARS) throw new Error("That SVG is too large; keep it under 150 KB.");
    return url;
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, RASTER_SIZE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't read that image.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/png");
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
  const [emoji, setEmoji] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const color: ProjectColor = value?.color ?? "gray";

  return (
    <Popover>
      {/* Outside the popup, so a pick still lands if the popup closes while the file dialog is open. */}
      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setUploadError(null);
          iconImage(file)
            .then((image) => onChange({ glyph: value?.glyph ?? "stack", color, image }))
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
            aria-label="Change project icon"
            className="text-muted-ink"
          />
        }
      >
        <ProjectGlyph icon={value ?? undefined} size={16} />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-[340px] gap-0 p-0">
        <div className="flex items-center justify-between px-5 pt-5 pb-4">
          {PROJECT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              title={c[0]!.toUpperCase() + c.slice(1)}
              aria-label={`${c} color`}
              aria-pressed={color === c}
              className="size-5 cursor-pointer rounded-full ring-offset-2 ring-offset-popover transition-[box-shadow,scale] duration-(--duration-fast) hover:scale-110 aria-pressed:ring-[1.5px]"
              style={{ backgroundColor: COLOR_HEX[c], ["--tw-ring-color" as string]: COLOR_HEX[c] }}
              onClick={() => onChange({ ...value, glyph: value?.glyph ?? "stack", color: c })}
            />
          ))}
        </div>

        <div className="grid grid-cols-8 gap-1.5 px-4 pb-4">
          {Object.entries(GLYPHS).map(([id, Glyph]) => {
            const selected = !value?.image && value?.glyph === id;
            return (
              <button
                key={id}
                type="button"
                title={id}
                aria-label={`${id} icon`}
                aria-pressed={selected}
                className={cn(
                  "flex size-8 cursor-pointer items-center justify-center rounded-(--radius-sm) text-muted-ink hover:bg-surface-card",
                  selected && "bg-surface-card",
                )}
                onClick={() => onChange({ glyph: id, color })}
              >
                <Glyph size={16} style={{ color: COLOR_HEX[color] }} />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 px-4 pb-4">
          <Input
            value={emoji}
            placeholder="🦊"
            aria-label="Emoji"
            title="Type or paste an emoji"
            className="h-8 flex-1"
            onChange={(e) => {
              setEmoji(e.target.value);
              const picked = firstEmoji(e.target.value);
              if (picked) {
                onChange({ glyph: picked, color });
                setEmoji("");
              }
            }}
          />
          <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
            <UploadIcon size={13} />
            Upload
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={value === null} onClick={() => onChange(null)}>
            Reset
          </Button>
        </div>
        {uploadError && <p className="-mt-2 px-4 pb-4 type-caption text-error-ink">{uploadError}</p>}
      </PopoverContent>
    </Popover>
  );
}
