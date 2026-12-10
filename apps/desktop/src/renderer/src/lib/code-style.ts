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

const NUMBER_OR_PX_RE = /^(\d+(?:\.\d+)?)(px)?$/i;
const PX_RE = /^(\d+(?:\.\d+)?)px$/i;
const PERCENT_RE = /^(\d+(?:\.\d+)?)%$/;
const UNITLESS_RE = /^(\d+(?:\.\d+)?)$/;

/** Resolves a CSS font-size token (px, unitless, rem, em, etc.) to pixels, or null if invalid. */
export function parseCssFontSizePx(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const direct = NUMBER_OR_PX_RE.exec(trimmed);

  if (direct) {
    const n = Number.parseFloat(direct[1] ?? '');

    return Number.isFinite(n) && n > 0 ? n : null;
  }

  if (typeof document === 'undefined' || !document.body) return null;

  const probe = document.createElement('span');
  probe.style.display = 'none';
  probe.style.fontSize = trimmed;
  if (!probe.style.fontSize) return null;

  document.body.append(probe);
  const computed = getComputedStyle(probe).fontSize;
  probe.remove();

  const pxMatch = PX_RE.exec(computed.trim());
  if (!pxMatch) return null;
  const px = Number.parseFloat(pxMatch[1] ?? '');

  return Number.isFinite(px) && px > 0 ? px : null;
}

/** Resolves a CSS line-height token (px, %, unitless multiple, or CSS length) to pixels, or null if invalid. */
export function parseCssLineHeightPx(
  raw: string,
  sizePx: number,
): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const pxMatch = PX_RE.exec(trimmed);

  if (pxMatch) {
    const px = Number.parseFloat(pxMatch[1] ?? '');

    return Number.isFinite(px) && px > 0 ? px : null;
  }

  const pctMatch = PERCENT_RE.exec(trimmed);

  if (pctMatch) {
    const pct = Number.parseFloat(pctMatch[1] ?? '');

    return Number.isFinite(pct) && pct > 0
      ? Math.round(sizePx * (pct / 100))
      : null;
  }

  const unitlessMatch = UNITLESS_RE.exec(trimmed);

  if (unitlessMatch) {
    const mult = Number.parseFloat(unitlessMatch[1] ?? '');

    return Number.isFinite(mult) && mult > 0 ? Math.round(sizePx * mult) : null;
  }

  if (typeof document === 'undefined' || !document.body) return null;

  const probe = document.createElement('span');
  probe.style.display = 'none';
  probe.style.fontSize = `${sizePx}px`;
  probe.style.lineHeight = trimmed;
  if (!probe.style.lineHeight) return null;

  document.body.append(probe);
  const computed = getComputedStyle(probe).lineHeight;
  probe.remove();

  const resolved = PX_RE.exec(computed.trim());
  if (!resolved) return null;
  const px = Number.parseFloat(resolved[1] ?? '');

  return Number.isFinite(px) && px > 0 ? Math.round(px) : null;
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
  const size =
    parseCssFontSizePx(root.getPropertyValue('--text-terminal-size')) ??
    base.size;

  const rawLeading = root.getPropertyValue('--text-terminal-leading').trim();
  let lineHeight: number;

  if (rawLeading) {
    lineHeight =
      parseCssLineHeightPx(rawLeading, size) ??
      (size === base.size
        ? base.lineHeight
        : Math.round(size * (base.lineHeight / base.size)));
  } else {
    // Keep the theme's code leading ratio when size was overridden without an explicit terminal leading.
    const baseRatio = base.lineHeight / base.size;
    lineHeight =
      size === base.size ? base.lineHeight : Math.round(size * baseRatio);
  }

  return {family, size, lineHeight};
}
