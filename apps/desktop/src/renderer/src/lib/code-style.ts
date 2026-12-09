/**
 * The theme's code tokens, resolved for the views that can't read CSS: Monaco and xterm take plain values at
 * creation. Read lazily, after applyTheme() has set data-theme, never at module load.
 */

/** A colour token as #rrggbb or #rrggbbaa, the only form Monaco's theme parser takes. */
export function cssColor(name: string): string {
  const probe = document.createElement('span');
  probe.style.display = 'none';
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  // Computed colours can stay in OKLCH. Canvas converts any CSS colour to sRGB bytes.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  if (!context) return '#000000';
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data;
  const byte = (n: number) => n.toString(16).padStart(2, '0');

  return `#${byte(r)}${byte(g)}${byte(b)}${a < 255 ? byte(a) : ''}`;
}

/** The code type style: family, size in px and line height in px (themes give it as px or a multiple). */
export function codeFont(): {family: string; size: number; lineHeight: number} {
  const root = getComputedStyle(document.documentElement);
  const size =
    Number.parseFloat(root.getPropertyValue('--text-code-size')) || 13;

  const leading = root.getPropertyValue('--text-code-leading').trim();
  const lineHeight = leading.endsWith('px')
    ? Number.parseFloat(leading)
    : Math.round(size * (Number.parseFloat(leading) || 1.5));

  const family =
    root.getPropertyValue('--font-mono').trim() || 'ui-monospace, monospace';

  return {family, size, lineHeight};
}

/**
 * The terminal type style from the active theme: `--font-terminal`, `--text-terminal-size` and
 * `--text-terminal-leading` when a theme sets them, otherwise falling back to `codeFont()`.
 */
export function terminalFont(): {
  family: string;
  size: number;
  lineHeight: number;
} {
  const base = codeFont();
  const root = getComputedStyle(document.documentElement);

  const family = root.getPropertyValue('--font-terminal').trim() || base.family;
  const rawSize = Number.parseFloat(
    root.getPropertyValue('--text-terminal-size'),
  );

  const size = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : base.size;

  const rawLeading = root.getPropertyValue('--text-terminal-leading').trim();
  let lineHeight: number;

  if (rawLeading) {
    if (rawLeading.endsWith('px')) {
      const px = Number.parseFloat(rawLeading);
      lineHeight = Number.isFinite(px) && px > 0 ? px : base.lineHeight;
    } else {
      const mult = Number.parseFloat(rawLeading);
      lineHeight =
        Number.isFinite(mult) && mult > 0
          ? Math.round(size * mult)
          : base.lineHeight;
    }
  } else {
    // Keep the theme's code leading ratio when size was overridden without an explicit terminal leading.
    const baseRatio = base.lineHeight / base.size;
    lineHeight =
      size === base.size ? base.lineHeight : Math.round(size * baseRatio);
  }

  return {family, size, lineHeight};
}
