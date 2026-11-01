const MAX_PAGE_BYTES = 3_000_000;
const MAX_ICON_BYTES = 200_000;
const TIMEOUT_MS = 8_000;

/**
 * The site behind an MCP endpoint: `mcp.posthog.com` → `posthog.com`. Endpoints rarely serve icons
 * themselves, and many answer every path with 401.
 */
export function siteOf(url: string): string | undefined {
  let host: string;

  try {
    host = new URL(url).hostname;
  } catch {
    return undefined;
  }

  if (/^[\d.]+$/.test(host) || host === 'localhost' || !host.includes('.'))
    return undefined;
  const labels = host.split('.');
  // Second-level registries like co.uk or com.au keep one more label.
  const keep =
    labels.length > 2 &&
    labels.at(-1)!.length === 2 &&
    labels.at(-2)!.length <= 3
      ? 3
      : 2;

  return labels.slice(-keep).join('.');
}

/** Finds and caches a logo for each site, as a data URL a renderer can show without loading remote images. */
export class IconFinder {
  private readonly icons = new Map<string, string | null>();
  private readonly finding = new Set<string>();

  constructor(private readonly onFound: () => void) {}

  /** The site's icon if it's known; otherwise starts looking and calls `onFound` once there's one. */
  get(url: string): string | undefined {
    const site = siteOf(url);
    if (!site) return undefined;
    if (this.icons.has(site)) return this.icons.get(site) ?? undefined;

    if (!this.finding.has(site)) {
      this.finding.add(site);
      void findIcon(site)
        .catch(() => null)
        .then(icon => {
          this.icons.set(site, icon);
          this.finding.delete(site);
          if (icon) this.onFound();
        });
    }

    return undefined;
  }
}

async function findIcon(site: string): Promise<string | null> {
  const home = `https://${site}/`;
  const candidates = [
    ...iconLinks(await fetchText(home).catch(() => ''), home),
    new URL('/favicon.ico', home).href,
  ];

  for (const candidate of candidates) {
    const icon = await fetchImage(candidate).catch(() => null);
    if (icon) return icon;
  }

  return null;
}

/** Icons a page declares, best first: large touch icons, then SVG, then the rest by size. */
export function iconLinks(html: string, base: string): string[] {
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].flatMap(([tag]) => {
    const rel = attr(tag, 'rel')?.toLowerCase() ?? '';
    const href = attr(tag, 'href');
    if (
      !href ||
      !/\b(icon|apple-touch-icon)\b/.test(rel) ||
      /mask-icon/.test(rel)
    )
      return [];
    let url: string;

    try {
      url = new URL(href, base).href;
    } catch {
      return [];
    }

    const size = Math.max(
      0,
      ...(attr(tag, 'sizes') ?? '')
        .split(/\s+/)
        .map(s => Number.parseInt(s, 10) || 0),
    );

    const svg =
      attr(tag, 'type') === 'image/svg+xml' || /\.svg(\?|$)/i.test(href);

    const touch = rel.includes('apple-touch-icon');
    // Big enough to look sharp at 36px on a retina screen, without fetching a huge file.
    const score =
      touch && size >= 64 && size <= 256 ? 3 : svg ? 2 : size >= 32 ? 1 : 0;

    return [{url, score, size}];
  });

  links.sort(
    (a, b) =>
      b.score - a.score || Math.abs(a.size - 128) - Math.abs(b.size - 128),
  );

  return links.map(l => l.url);
}

function attr(tag: string, name: string): string | undefined {
  const match = tag.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'),
  );

  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'follow',
  });

  if (!res.ok || !res.headers.get('content-type')?.includes('html')) return '';
  const body = await readLimited(res, MAX_PAGE_BYTES, true);

  return body ? new TextDecoder().decode(body) : '';
}

async function fetchImage(url: string): Promise<string | null> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'follow',
  });

  const type = res.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  if (!res.ok || !type.startsWith('image/')) return null;
  const body = await readLimited(res, MAX_ICON_BYTES);

  return body && body.length > 0
    ? `data:${type};base64,${Buffer.from(body).toString('base64')}`
    : null;
}

/** The body, or null past `max` bytes; with `truncate`, the first `max` bytes (a cut-off page still holds its <head>). */
async function readLimited(
  res: Response,
  max: number,
  truncate = false,
): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;

    if (total > max) {
      await reader.cancel();
      if (!truncate) return null;
      break;
    }
  }

  return Buffer.concat(chunks);
}
