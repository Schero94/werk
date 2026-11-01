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
  const parts = value.match(/[\d.]+/g)?.map(Number) ?? [];
  if (!value.startsWith('rgb') || parts.length < 3) return '#000000';
  const [r, g, b, a = 1] = parts as [number, number, number, number?];
  const byte = (n: number) =>
    Math.round(Math.min(255, Math.max(0, n)))
      .toString(16)
      .padStart(2, '0');

  return `#${byte(r)}${byte(g)}${byte(b)}${a < 1 ? byte(a * 255) : ''}`;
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
