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
