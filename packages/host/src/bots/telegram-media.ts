import {createHash} from 'node:crypto';
import {lstat, readFile, realpath, stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {
  basename,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
  sep,
} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';

import type {CoreEvent} from '@n8n-loop/protocol';
import {SHOW_PAGE} from '@n8n-loop/protocol/host-api/canvas';
import {kitUrl, previewKey} from '@n8n-loop/protocol/host-api/preview';
import {
  checkView,
  SHOW_VIEW,
  type ViewElement,
  type ViewSpec,
} from '@n8n-loop/protocol/host-api/views';

import {kitAsset} from '../canvas/canvas-assets';
import {canvasDocument} from '../canvas/canvas-kit';
import {
  PREVIEW_MANIFEST_NAME,
  readPreviewCasAsset,
} from '../canvas/preview-cas';
import type {WorkspaceMount} from '../workspace/workspace-fs';
import {
  TELEGRAM_MAX_AUDIO_BYTES,
  TELEGRAM_MAX_DOCUMENT_BYTES,
  TELEGRAM_MAX_PHOTO_BYTES,
  TELEGRAM_MAX_VIDEO_BYTES,
} from './telegram-client';

/** Default maximum number of media attachments sent to Telegram for a single bot turn. */
export const MAX_TELEGRAM_MEDIA_PER_TURN = 5;

export interface HtmlToPngOptions {
  width?: number;
  maxHeight?: number;
}

/**
 * Optional headless HTML-to-PNG renderer (e.g. Electron's offscreen BrowserWindow in desktop,
 * or a Playwright/Chromium adapter). Returning `null` triggers graceful fallback.
 */
export type HtmlToPngRenderer = (
  html: string,
  options?: HtmlToPngOptions,
) => Promise<Buffer | null>;

export interface OutboundTelegramMedia {
  kind: 'photo' | 'document' | 'video' | 'audio';
  bytes: Uint8Array;
  filename: string;
  contentType: string;
  caption?: string;
  /** Resolved path on disk when loaded from a local workspace file. */
  sourcePath?: string;
  /** Modification timestamp (`mtimeMs`) when loaded from a local workspace file. */
  sourceMtimeMs?: number;
  /** True when the assistant explicitly linked/embedded this file via `[label](path)` or `![alt](path)`. */
  explicit?: boolean;
}

export interface ExtractTelegramMediaOptions {
  workspaceDirs?: readonly WorkspaceMount[];
  /** Saved previews directory for the thread (`<attachmentsDir>/previews`), for resolving `show_page` `dir` mode. */
  previewsDir?: string;
  renderHtmlToPng?: HtmlToPngRenderer;
  maxItems?: number;
  /**
   * Epoch timestamp (ms) when the turn started. When set (or present on `turn.started` in `turnEvents`),
   * implicit workspace file candidates must have `mtimeMs >= turnStartedAtMs - 2000` unless written by `write_file`.
   */
  turnStartedAtMs?: number;
  /**
   * Previously delivered workspace file `mtimeMs` values keyed by resolved path for this bot.
   * Prevents re-attaching an untouched file implicitly across turns unless explicitly linked in Markdown.
   */
  previouslySentFiles?: ReadonlyMap<string, number>;
}

interface DetectedImage {
  ext: string;
  contentType: string;
  kind: 'photo' | 'document';
}

export interface DetectedMedia {
  ext: string;
  contentType: string;
  kind: 'photo' | 'document' | 'video' | 'audio';
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.m4v']);
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.flac']);
const HTML_EXTENSIONS = new Set(['.html', '.htm']);
const MEDIA_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ...HTML_EXTENSIONS,
]);

const MEDIA_EXT_PATTERN =
  '(?:png|jpe?g|webp|gif|mp4|mov|webm|m4v|wav|mp3|m4a|ogg|flac|html?)';

/** Filesystem mtime clock slack (2s) when checking whether an implicit file was generated during the turn. */
const IMPLICIT_MEDIA_MTIME_SLACK_MS = 2_000;

const VISUAL_VIEW_COMPONENTS = new Set([
  'Chart',
  'Compare',
  'Days',
  'Stats',
  'Schedule',
  'Route',
  'Headline',
  'Steps',
  'Progress',
  'Events',
  'Rows',
  'Fields',
  'Tabs',
]);

/** Inspects magic bytes to confirm a buffer is a supported image format and chooses photo vs document delivery. */
export function detectImageFormat(bytes: Uint8Array): DetectedImage | null {
  if (bytes.byteLength < 8 || bytes.byteLength > TELEGRAM_MAX_DOCUMENT_BYTES) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return {
      ext: 'png',
      contentType: 'image/png',
      kind: bytes.byteLength > TELEGRAM_MAX_PHOTO_BYTES ? 'document' : 'photo',
    };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return {
      ext: 'jpg',
      contentType: 'image/jpeg',
      kind: bytes.byteLength > TELEGRAM_MAX_PHOTO_BYTES ? 'document' : 'photo',
    };
  }

  // GIF: GIF87a or GIF89a (send as document to preserve animation in Telegram)
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return {
      ext: 'gif',
      contentType: 'image/gif',
      kind: 'document',
    };
  }

  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return {
      ext: 'webp',
      contentType: 'image/webp',
      kind: bytes.byteLength > TELEGRAM_MAX_PHOTO_BYTES ? 'document' : 'photo',
    };
  }

  return null;
}

function hasFtypBox(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  );
}

function hasEbmlHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

function hasWavHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  );
}

function hasMp3Header(bytes: Uint8Array): boolean {
  // ID3 tag header: "ID3"
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0x49 &&
    bytes[1] === 0x44 &&
    bytes[2] === 0x33
  ) {
    return true;
  }

  // Raw MPEG audio frame sync: FF FB, FF F3, or FF F2
  return (
    bytes.byteLength >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2)
  );
}

function hasOggHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  );
}

function hasFlacHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x66 &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x61 &&
    bytes[3] === 0x43
  );
}

function looksLikeHtml(bytes: Uint8Array): boolean {
  if (
    bytes.byteLength === 0 ||
    bytes.byteLength > TELEGRAM_MAX_DOCUMENT_BYTES
  ) {
    return false;
  }

  const probeLen = Math.min(bytes.byteLength, 4096);

  for (let i = 0; i < probeLen; i++) {
    if (bytes[i] === 0x00) return false;
  }

  const head = Buffer.from(bytes.subarray(0, probeLen))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();

  if (!head) return false;
  if (head.startsWith('<')) return true;

  return /<(?:!doctype\s+html|html|head|body|div|main|section|article|table|svg|script|style|p|h[1-6])\b/i.test(
    head,
  );
}

/**
 * Inspects magic bytes (and optional file extension hint) to confirm a buffer is a supported
 * image, video, or audio format within Telegram's upload size bounds.
 */
export function detectMediaFormat(
  bytes: Uint8Array,
  extHint?: string,
): DetectedMedia | null {
  if (bytes.byteLength === 0) return null;

  const ext = extHint
    ? extHint.startsWith('.')
      ? extHint.toLowerCase()
      : `.${extHint.toLowerCase()}`
    : undefined;

  if (ext !== undefined) {
    if (IMAGE_EXTENSIONS.has(ext)) {
      return detectImageFormat(bytes);
    }

    if (VIDEO_EXTENSIONS.has(ext)) {
      if (bytes.byteLength > TELEGRAM_MAX_VIDEO_BYTES) return null;

      if (ext === '.webm') {
        return hasEbmlHeader(bytes)
          ? {ext: 'webm', contentType: 'video/webm', kind: 'video'}
          : null;
      }

      if (!hasFtypBox(bytes)) return null;

      if (ext === '.mov') {
        return {ext: 'mov', contentType: 'video/quicktime', kind: 'video'};
      }

      return {
        ext: ext === '.m4v' ? 'm4v' : 'mp4',
        contentType: 'video/mp4',
        kind: 'video',
      };
    }

    if (AUDIO_EXTENSIONS.has(ext)) {
      if (bytes.byteLength > TELEGRAM_MAX_AUDIO_BYTES) return null;

      switch (ext) {
        case '.wav':
          return hasWavHeader(bytes)
            ? {ext: 'wav', contentType: 'audio/wav', kind: 'audio'}
            : null;
        case '.mp3':
          return hasMp3Header(bytes)
            ? {ext: 'mp3', contentType: 'audio/mpeg', kind: 'audio'}
            : null;
        case '.ogg':
          return hasOggHeader(bytes)
            ? {ext: 'ogg', contentType: 'audio/ogg', kind: 'audio'}
            : null;
        case '.m4a':
          return hasFtypBox(bytes)
            ? {ext: 'm4a', contentType: 'audio/mp4', kind: 'audio'}
            : null;
        case '.flac':
          return hasFlacHeader(bytes)
            ? {ext: 'flac', contentType: 'audio/flac', kind: 'audio'}
            : null;
        default:
          return null;
      }
    }

    if (HTML_EXTENSIONS.has(ext)) {
      if (bytes.byteLength > TELEGRAM_MAX_DOCUMENT_BYTES) return null;

      return looksLikeHtml(bytes)
        ? {
            ext: ext === '.htm' ? 'htm' : 'html',
            contentType: 'text/html; charset=utf-8',
            kind: 'document',
          }
        : null;
    }

    return null;
  }

  const image = detectImageFormat(bytes);
  if (image) return image;

  if (bytes.byteLength <= TELEGRAM_MAX_AUDIO_BYTES) {
    if (hasWavHeader(bytes)) {
      return {ext: 'wav', contentType: 'audio/wav', kind: 'audio'};
    }

    if (hasOggHeader(bytes)) {
      return {ext: 'ogg', contentType: 'audio/ogg', kind: 'audio'};
    }

    if (hasFlacHeader(bytes)) {
      return {ext: 'flac', contentType: 'audio/flac', kind: 'audio'};
    }

    if (hasMp3Header(bytes)) {
      return {ext: 'mp3', contentType: 'audio/mpeg', kind: 'audio'};
    }
  }

  if (bytes.byteLength <= TELEGRAM_MAX_VIDEO_BYTES) {
    if (hasEbmlHeader(bytes)) {
      return {ext: 'webm', contentType: 'video/webm', kind: 'video'};
    }

    if (hasFtypBox(bytes)) {
      const brand =
        bytes.byteLength >= 12
          ? String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!)
          : '';

      if (brand === 'M4A ') {
        return {ext: 'm4a', contentType: 'audio/mp4', kind: 'audio'};
      }

      if (brand === 'qt  ') {
        return {ext: 'mov', contentType: 'video/quicktime', kind: 'video'};
      }

      return {ext: 'mp4', contentType: 'video/mp4', kind: 'video'};
    }
  }

  return null;
}

function slugifyFilename(title: string, fallback: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  return cleaned || fallback;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Extracts standalone SVG markup if the HTML input is essentially a single SVG diagram without scripts. */
function extractStandaloneSvg(html: string): string | null {
  const trimmed = html.trim();
  if (/<script\b/i.test(trimmed)) return null;

  if (/^<svg\b[\s\S]*<\/svg>$/i.test(trimmed)) {
    return trimmed;
  }

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(trimmed);
  const inner = bodyMatch?.[1]?.trim();

  if (inner && /^<svg\b[\s\S]*<\/svg>$/i.test(inner)) {
    return inner;
  }

  return null;
}

function wrapSvgForPngRender(title: string, svg: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 16px; background: #ffffff; color: #111827; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    svg { display: block; max-width: 100%; height: auto; }
  </style></head><body>${svg}</body></html>`;
}

/** Returns true when a validated `show_view` spec contains structured visual elements worth rendering. */
function isVisualViewSpec(spec: ViewSpec): boolean {
  return Object.values(spec.elements).some(el =>
    VISUAL_VIEW_COMPONENTS.has(el.type),
  );
}

function formatInlineHtml(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  out = out.replace(/\^([^^\n]+)\^/g, '<sup>$1</sup>');
  out = out.replace(/ · /g, '<span class="dot"> · </span>');
  out = out.replace(/ → /g, '<span class="arrow"> → </span>');

  return out;
}

function renderChartSvg(props: Record<string, unknown>): string {
  const type = props.type === 'bar' ? 'bar' : 'line';
  const rawValues = Array.isArray(props.values)
    ? props.values.filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v),
      )
    : [];

  if (rawValues.length < 2) return '';

  const labels = Array.isArray(props.labels)
    ? props.labels.map(l => String(l))
    : [];

  const good = typeof props.good === 'boolean' ? props.good : undefined;
  const stroke =
    good === true ? '#16a34a' : good === false ? '#dc2626' : '#2563eb';

  const fill =
    good === true
      ? 'rgba(22, 163, 74, 0.14)'
      : good === false
        ? 'rgba(220, 38, 38, 0.14)'
        : 'rgba(37, 99, 235, 0.14)';

  const width = 580;
  const height = 160;
  const padX = 24;
  const padTop = 18;
  const padBottom = labels.length > 0 ? 30 : 18;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;

  const minVal = Math.min(...rawValues);
  const maxVal = Math.max(...rawValues);
  const span = maxVal - minVal || 1;

  if (type === 'bar') {
    const baseMin = Math.min(0, minVal);
    const barSpan = maxVal - baseMin || 1;
    const gap = 8;
    const barW = Math.max(
      6,
      (plotW - gap * (rawValues.length - 1)) / rawValues.length,
    );

    const bars = rawValues
      .map((val, i) => {
        const x = padX + i * (barW + gap);
        const h = Math.max(2, ((val - baseMin) / barSpan) * plotH);
        const y = padTop + (plotH - h);
        const label = labels[i];
        const labelEl = label
          ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="11" fill="#6b7280">${escapeHtml(label)}</text>`
          : '';

        const valEl = `<text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(12, y - 4).toFixed(1)}" text-anchor="middle" font-size="10" fill="#374151">${escapeHtml(String(val))}</text>`;

        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${stroke}" opacity="0.85" />${valEl}${labelEl}`;
      })
      .join('');

    return `<div class="band"><svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg">${bars}</svg></div>`;
  }

  const pts = rawValues.map((val, i) => {
    const x = padX + (i / (rawValues.length - 1)) * plotW;
    const y = padTop + plotH - ((val - minVal) / span) * plotH;

    return {x, y, val, label: labels[i]};
  });

  const linePath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L ${pts[pts.length - 1]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${pts[0]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const dots = pts
    .map(
      p =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="${stroke}" />`,
    )
    .join('');

  const labelEls = pts
    .map(p =>
      p.label
        ? `<text x="${p.x.toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="11" fill="#6b7280">${escapeHtml(p.label)}</text>`
        : '',
    )
    .join('');

  return `<div class="band"><svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg"><path d="${areaPath}" fill="${fill}" /><path d="${linePath}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />${dots}${labelEls}</svg></div>`;
}

function renderViewElement(spec: ViewSpec, key: string, depth = 0): string {
  if (depth > 12) return '';
  const el: ViewElement | undefined = spec.elements[key];
  if (!el) return '';
  const p = el.props;

  switch (el.type) {
    case 'Stack': {
      const dir = p.direction === 'horizontal' ? 'row' : 'col';
      const inner = el.children
        .filter(c => spec.elements[c]?.type !== 'Button')
        .map(c => renderViewElement(spec, c, depth + 1))
        .join('');

      return `<div class="stack stack-${dir}">${inner}</div>`;
    }

    case 'Tabs': {
      const tabs = Array.isArray(p.tabs)
        ? (p.tabs as Array<{label: string; value?: string}>)
        : [];

      const selected =
        typeof p.selected === 'number' &&
        p.selected >= 0 &&
        p.selected < tabs.length
          ? p.selected
          : 0;

      const header = tabs
        .map(
          (t, idx) =>
            `<span class="tab${idx === selected ? ' active' : ''}">${escapeHtml(t.label)}${t.value ? ` <span class="tab-val">${escapeHtml(t.value)}</span>` : ''}</span>`,
        )
        .join('');

      const activeChild = el.children[selected] ?? el.children[0];
      const body = activeChild
        ? renderViewElement(spec, activeChild, depth + 1)
        : '';

      return `<div class="tabs-bar">${header}</div>${body}`;
    }

    case 'Headline': {
      const value = String(p.value ?? '');
      const title = typeof p.title === 'string' ? p.title : '';
      const change = typeof p.change === 'string' ? p.change : '';
      const good = typeof p.good === 'boolean' ? p.good : undefined;
      const detail = typeof p.detail === 'string' ? p.detail : '';
      const toneClass =
        good === true ? 'tone-good' : good === false ? 'tone-bad' : 'muted';

      return `<div class="band headline">
        <div class="headline-row">
          <span class="headline-val">${escapeHtml(value)}</span>
          ${title ? `<span class="headline-title">${escapeHtml(title)}</span>` : ''}
          ${change ? `<span class="headline-change ${toneClass}">${escapeHtml(change)}</span>` : ''}
        </div>
        ${detail ? `<div class="muted small">${formatInlineHtml(detail)}</div>` : ''}
      </div>`;
    }

    case 'Stats': {
      const items = Array.isArray(p.items)
        ? (p.items as Array<{
            label: string;
            value: string;
            change?: string;
            good?: boolean;
          }>)
        : [];

      const cells = items
        .map(item => {
          const toneClass =
            item.good === true
              ? 'tone-good'
              : item.good === false
                ? 'tone-bad'
                : 'muted';

          return `<div class="stat">
            <div class="stat-label">${escapeHtml(item.label)}</div>
            <div class="stat-val">${escapeHtml(item.value)}</div>
            ${item.change ? `<div class="stat-change ${toneClass}">${escapeHtml(item.change)}</div>` : ''}
          </div>`;
        })
        .join('');

      return `<div class="band stats">${cells}</div>`;
    }

    case 'Chart':
      return renderChartSvg(p);

    case 'Compare': {
      const columns = Array.isArray(p.columns)
        ? p.columns.map(c => String(c))
        : [];

      const rows = Array.isArray(p.rows)
        ? (p.rows as Array<{label: string; values: string[]; best?: number}>)
        : [];

      const head = `<tr><th></th>${columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr>`;
      const body = rows
        .map(
          r =>
            `<tr><td class="cmp-label">${escapeHtml(r.label)}</td>${r.values
              .map(
                (v, i) =>
                  `<td class="${r.best === i ? 'cmp-best' : ''}">${formatInlineHtml(String(v))}</td>`,
              )
              .join('')}</tr>`,
        )
        .join('');

      return `<div class="band"><table class="compare"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
    }

    case 'Days': {
      const items = Array.isArray(p.items)
        ? (p.items as Array<{
            label: string;
            note?: string;
            low: number;
            high: number;
          }>)
        : [];

      if (items.length === 0) return '';
      const unit = typeof p.unit === 'string' ? p.unit : '';
      const globalLow = Math.min(...items.map(i => i.low));
      const globalHigh = Math.max(...items.map(i => i.high));
      const span = globalHigh - globalLow || 1;

      const rows = items
        .map(item => {
          const leftPct = ((item.low - globalLow) / span) * 100;
          const widthPct = Math.max(4, ((item.high - item.low) / span) * 100);

          return `<div class="day-row">
            <div class="day-label">${escapeHtml(item.label)}${item.note ? `<div class="muted tiny">${escapeHtml(item.note)}</div>` : ''}</div>
            <div class="day-num muted">${escapeHtml(String(item.low))}${escapeHtml(unit)}</div>
            <div class="day-track"><div class="day-bar" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></div></div>
            <div class="day-num strong">${escapeHtml(String(item.high))}${escapeHtml(unit)}</div>
          </div>`;
        })
        .join('');

      return `<div class="band days">${rows}</div>`;
    }

    case 'Schedule': {
      const items = Array.isArray(p.items)
        ? (p.items as Array<{
            start: string;
            end?: string;
            title: string;
            detail?: string;
            quiet?: boolean;
          }>)
        : [];

      const rows = items
        .map(
          item => `<div class="sched-row${item.quiet ? ' quiet' : ''}">
            <div class="sched-time">${escapeHtml(item.start)}${item.end ? `<div class="muted tiny">${escapeHtml(item.end)}</div>` : ''}</div>
            <div class="sched-bar"></div>
            <div class="sched-body">
              <div class="sched-title">${escapeHtml(item.title)}</div>
              ${item.detail ? `<div class="muted small">${formatInlineHtml(item.detail)}</div>` : ''}
            </div>
          </div>`,
        )
        .join('');

      return `<div class="band schedule">${rows}</div>`;
    }

    case 'Route': {
      const stops = Array.isArray(p.stops)
        ? (p.stops as Array<{
            time?: string;
            code?: string;
            place: string;
            leg?: string;
          }>)
        : [];

      const rows = stops
        .map(
          (stop, idx) => `<div class="route-stop">
            <div class="route-rail"><span class="route-dot"></span>${idx < stops.length - 1 ? '<span class="route-line"></span>' : ''}</div>
            <div class="route-info">
              <div class="route-head">
                ${stop.time ? `<span class="strong">${escapeHtml(stop.time)}</span>` : ''}
                ${stop.code ? `<span class="chip">${escapeHtml(stop.code)}</span>` : ''}
                <span>${escapeHtml(stop.place)}</span>
              </div>
              ${stop.leg ? `<div class="muted small route-leg">${formatInlineHtml(stop.leg)}</div>` : ''}
            </div>
          </div>`,
        )
        .join('');

      return `<div class="band route">${rows}</div>`;
    }

    case 'Steps': {
      const steps = Array.isArray(p.steps) ? p.steps.map(s => String(s)) : [];
      const at = typeof p.at === 'number' ? p.at : 0;

      const cells = steps
        .map(
          (step, idx) =>
            `<div class="step${idx < at ? ' done' : idx === at ? ' current' : ''}">
              <div class="step-dot"></div>
              <div class="step-label">${escapeHtml(step)}</div>
            </div>`,
        )
        .join('');

      return `<div class="band steps">${cells}</div>`;
    }

    case 'Progress': {
      const label = String(p.label ?? '');
      const value = typeof p.value === 'number' ? p.value : 0;
      const max = typeof p.max === 'number' && p.max > 0 ? p.max : 100;
      const detail = typeof p.detail === 'string' ? p.detail : '';
      const pct = Math.max(0, Math.min(100, (value / max) * 100));

      return `<div class="band progress-wrap">
        <div class="progress-head"><span>${escapeHtml(label)}</span>${detail ? `<span class="muted small">${escapeHtml(detail)}</span>` : ''}</div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct.toFixed(1)}%"></div></div>
      </div>`;
    }

    case 'Rows': {
      const inner = el.children
        .map(c => renderViewElement(spec, c, depth + 1))
        .join('');

      return `<div class="band rows">${inner}</div>`;
    }

    case 'Group': {
      const label = String(p.label ?? '');
      const count = typeof p.count === 'number' ? ` (${p.count})` : '';

      return `<div class="group-hdr">${escapeHtml(label)}${escapeHtml(count)}</div>`;
    }

    case 'Row': {
      const title = String(p.title ?? '');
      const qualifier = typeof p.qualifier === 'string' ? p.qualifier : '';
      const sub = typeof p.sub === 'string' ? p.sub : '';
      const value = typeof p.value === 'string' ? p.value : '';
      const valueSub = typeof p.valueSub === 'string' ? p.valueSub : '';
      const tag = p.tag as {label: string; tone?: string} | undefined;
      const valueTone = typeof p.valueTone === 'string' ? p.valueTone : '';
      const quiet = p.quiet === true;
      const tagTone =
        tag?.tone === 'good'
          ? 'chip-good'
          : tag?.tone === 'warn'
            ? 'chip-warn'
            : tag?.tone === 'bad'
              ? 'chip-bad'
              : '';

      const valTone =
        valueTone === 'good'
          ? 'tone-good'
          : valueTone === 'warn'
            ? 'tone-warn'
            : valueTone === 'bad'
              ? 'tone-bad'
              : 'muted';

      const childrenHtml =
        p.open === true && el.children.length > 0
          ? `<div class="row-details">${el.children.map(c => renderViewElement(spec, c, depth + 1)).join('')}</div>`
          : '';

      return `<div class="list-row${quiet ? ' quiet' : ''}">
        <div class="list-main">
          <div class="list-title-line">
            <span class="list-title">${formatInlineHtml(title)}</span>
            ${qualifier ? `<span class="muted small">${escapeHtml(qualifier)}</span>` : ''}
            ${tag?.label ? `<span class="chip ${tagTone}">${escapeHtml(tag.label)}</span>` : ''}
          </div>
          ${sub ? `<div class="muted small">${formatInlineHtml(sub)}</div>` : ''}
        </div>
        ${
          value || valueSub
            ? `<div class="list-right">
                ${value ? `<div class="strong">${escapeHtml(value)}</div>` : ''}
                ${valueSub ? `<div class="tiny ${valTone}">${escapeHtml(valueSub)}</div>` : ''}
              </div>`
            : ''
        }
      </div>${childrenHtml}`;
    }

    case 'Section': {
      const label = String(p.label ?? '');
      const inner = el.children
        .map(c => renderViewElement(spec, c, depth + 1))
        .join('');

      return `<div class="section"><div class="section-label">${escapeHtml(label)}</div>${inner}</div>`;
    }

    case 'Fields': {
      const items = Array.isArray(p.items)
        ? (p.items as Array<{label: string; value: string; strong?: boolean}>)
        : [];

      const split = p.split === true;
      const rows = items
        .map(
          item => `<div class="field-row${split ? ' split' : ''}">
            <span class="muted">${escapeHtml(item.label)}</span>
            <span class="${item.strong ? 'strong' : ''}">${formatInlineHtml(item.value)}</span>
          </div>`,
        )
        .join('');

      return `<div class="band fields">${rows}</div>`;
    }

    case 'Events': {
      const items = Array.isArray(p.items)
        ? (p.items as Array<{time: string; title: string; detail?: string}>)
        : [];

      const rows = items
        .map(
          (item, idx) => `<div class="event-row${idx === 0 ? ' first' : ''}">
            <span class="event-time muted tiny">${escapeHtml(item.time)}</span>
            <span class="event-title">${escapeHtml(item.title)}</span>
            ${item.detail ? `<span class="event-detail muted tiny">${escapeHtml(item.detail)}</span>` : ''}
          </div>`,
        )
        .join('');

      return `<div class="band events">${rows}</div>`;
    }

    case 'Text': {
      const text = String(p.text ?? '');
      const label = typeof p.label === 'string' ? p.label : '';
      const tone =
        p.tone === 'muted' ? 'muted' : p.tone === 'strong' ? 'strong' : '';

      return `<div class="band text-band">
        ${label ? `<div class="section-label">${escapeHtml(label)}</div>` : ''}
        <div class="text-body ${tone}">${formatInlineHtml(text)}</div>
      </div>`;
    }

    default:
      return '';
  }
}

/** Renders a `show_view` card spec into a clean, self-contained HTML document suitable for PNG capture. */
export function renderViewSpecToHtml(input: {
  title: string;
  meta?: string;
  right?: string;
  status?: {label: string; tone?: 'good' | 'warn' | 'bad'};
  source?: string;
  spec: ViewSpec;
}): string {
  const statusTone =
    input.status?.tone === 'good'
      ? 'chip-good'
      : input.status?.tone === 'warn'
        ? 'chip-warn'
        : input.status?.tone === 'bad'
          ? 'chip-bad'
          : '';

  const body = renderViewElement(input.spec, input.spec.root);

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(input.title)}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 16px;
    background: #f4f5f7;
    color: #111827;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    font-size: 14px;
    line-height: 1.45;
  }
  .card {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    overflow: hidden;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  }
  .card-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
    border-bottom: 1px solid #e5e7eb;
    background: #fafafa;
  }
  .card-title-wrap { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  .card-title { font-weight: 600; font-size: 15px; color: #111827; }
  .card-meta { color: #6b7280; font-size: 13px; }
  .card-right { color: #6b7280; font-size: 12px; white-space: nowrap; }
  .card-footer {
    padding: 10px 16px;
    border-top: 1px solid #e5e7eb;
    color: #6b7280;
    font-size: 12px;
    background: #fafafa;
  }
  .stack-col > .band + .band { border-top: 1px solid #f0f1f3; }
  .stack-row { display: flex; gap: 12px; }
  .band { padding: 14px 16px; }
  .muted { color: #6b7280; }
  .strong { font-weight: 600; color: #111827; }
  .small { font-size: 12.5px; }
  .tiny { font-size: 11.5px; }
  .tone-good { color: #15803d; }
  .tone-warn { color: #b45309; }
  .tone-bad { color: #b91c1c; }
  .chip {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: #f3f4f6;
    color: #374151;
  }
  .chip-good { background: #dcfce7; color: #166534; }
  .chip-warn { background: #fef3c7; color: #92400e; }
  .chip-bad { background: #fee2e2; color: #991b1b; }
  .headline-row { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .headline-val { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
  .headline-title { font-size: 15px; font-weight: 500; }
  .headline-change { font-size: 13px; font-weight: 600; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 12px; }
  .stat-label { font-size: 11.5px; color: #6b7280; margin-bottom: 2px; }
  .stat-val { font-size: 19px; font-weight: 700; }
  .stat-change { font-size: 12px; font-weight: 600; margin-top: 2px; }
  .compare { width: 100%; border-collapse: collapse; font-size: 13px; }
  .compare th, .compare td { text-align: left; padding: 7px 8px; border-bottom: 1px solid #f0f1f3; }
  .compare th { font-weight: 600; color: #374151; font-size: 12px; }
  .compare tr:last-child td { border-bottom: none; }
  .cmp-label { color: #6b7280; font-weight: 500; }
  .cmp-best { font-weight: 700; color: #111827; background: #f8fafc; }
  .days { display: flex; flex-direction: column; gap: 8px; }
  .day-row { display: grid; grid-template-columns: 110px 44px 1fr 44px; align-items: center; gap: 10px; }
  .day-num { font-size: 12.5px; text-align: right; }
  .day-track { position: relative; height: 6px; background: #e5e7eb; border-radius: 999px; overflow: hidden; }
  .day-bar { position: absolute; top: 0; bottom: 0; background: linear-gradient(90deg, #60a5fa, #2563eb); border-radius: 999px; }
  .schedule { display: flex; flex-direction: column; gap: 10px; }
  .sched-row { display: flex; gap: 12px; align-items: stretch; }
  .sched-row.quiet { opacity: 0.65; }
  .sched-time { width: 64px; font-size: 12px; font-weight: 600; flex-shrink: 0; }
  .sched-bar { width: 3px; border-radius: 2px; background: #2563eb; flex-shrink: 0; }
  .sched-row.quiet .sched-bar { background: #9ca3af; }
  .sched-title { font-weight: 600; font-size: 13.5px; }
  .route { display: flex; flex-direction: column; }
  .route-stop { display: flex; gap: 10px; }
  .route-rail { display: flex; flex-direction: column; align-items: center; width: 14px; padding-top: 5px; }
  .route-dot { width: 8px; height: 8px; border-radius: 999px; background: #2563eb; flex-shrink: 0; }
  .route-line { width: 2px; flex: 1; background: #d1d5db; min-height: 18px; margin: 2px 0; }
  .route-info { padding-bottom: 10px; }
  .route-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .route-leg { margin-top: 2px; }
  .steps { display: flex; gap: 8px; justify-content: space-between; }
  .step { flex: 1; text-align: center; }
  .step-dot { width: 10px; height: 10px; border-radius: 999px; background: #d1d5db; margin: 0 auto 6px; }
  .step.done .step-dot { background: #16a34a; }
  .step.current .step-dot { background: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.2); }
  .step-label { font-size: 11.5px; color: #6b7280; }
  .step.current .step-label { color: #111827; font-weight: 600; }
  .progress-head { display: flex; justify-content: space-between; margin-bottom: 6px; font-weight: 500; }
  .progress-track { height: 8px; background: #e5e7eb; border-radius: 999px; overflow: hidden; }
  .progress-fill { height: 100%; background: #2563eb; border-radius: 999px; }
  .rows { display: flex; flex-direction: column; gap: 8px; }
  .group-hdr { font-size: 11.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280; margin-top: 4px; }
  .list-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 4px 0; }
  .list-row.quiet { opacity: 0.65; }
  .list-title-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .list-title { font-weight: 600; }
  .list-right { text-align: right; flex-shrink: 0; }
  .row-details { margin-left: 12px; padding-left: 10px; border-left: 2px solid #e5e7eb; }
  .section { margin-top: 6px; }
  .section-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280; margin-bottom: 4px; }
  .fields { display: flex; flex-direction: column; gap: 6px; }
  .field-row { display: flex; gap: 12px; }
  .field-row.split { justify-content: space-between; }
  .events { display: flex; flex-direction: column; gap: 6px; }
  .event-row { display: flex; gap: 10px; align-items: baseline; }
  .event-row.first .event-title { font-weight: 600; }
  .event-time { width: 72px; flex-shrink: 0; }
  .event-detail { margin-left: auto; }
  .tabs-bar { display: flex; gap: 6px; padding: 10px 16px; border-bottom: 1px solid #f0f1f3; flex-wrap: wrap; }
  .tab { padding: 4px 10px; border-radius: 999px; font-size: 12px; background: #f3f4f6; color: #4b5563; }
  .tab.active { background: #111827; color: #ffffff; font-weight: 600; }
  .tab-val { opacity: 0.8; margin-left: 4px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #f3f4f6; padding: 1px 4px; border-radius: 4px; }
  .dot, .arrow { color: #9ca3af; }
</style>
</head>
<body>
  <div class="card">
    <div class="card-hdr">
      <div class="card-title-wrap">
        <span class="card-title">${escapeHtml(input.title)}</span>
        ${input.meta ? `<span class="card-meta">${escapeHtml(input.meta)}</span>` : ''}
      </div>
      ${
        input.status
          ? `<span class="chip ${statusTone}">${escapeHtml(input.status.label)}</span>`
          : input.right
            ? `<span class="card-right">${escapeHtml(input.right)}</span>`
            : ''
      }
    </div>
    ${body}
    ${input.source ? `<div class="card-footer">${escapeHtml(input.source)}</div>` : ''}
  </div>
</body>
</html>`;
}

function normalizeCandidatePath(raw: string): string | null {
  let cleaned = raw.trim();
  if (!cleaned) return null;

  if (cleaned.startsWith('<') && cleaned.endsWith('>')) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  // Strip optional Markdown title after path: `path.png "title"`
  cleaned = cleaned.replace(/\s+"[^"]*"\s*$/, '').trim();

  if (/^file:\/\//i.test(cleaned)) {
    try {
      return fileURLToPath(cleaned);
    } catch {
      return null;
    }
  }

  if (
    /^(?:[a-z][a-z0-9+.-]*:\/\/|data:|mailto:|tg:|loop:|javascript:)/i.test(
      cleaned,
    )
  ) {
    return null;
  }

  return cleaned;
}

function isPathInsideDir(targetPath: string, dirPath: string): boolean {
  const rel = relative(dirPath, targetPath);

  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Reject UNC and device paths before normalization can turn them into local paths.
const unsafePrefix = (path: string) => /^[\\/]{2}|^[\\/]\?\?[\\/]/.test(path);

interface WorkspaceRoot {
  name: string;
  path: string;
  canonical: string;
}

async function resolveAllowedRoots(
  workspaceDirs: readonly WorkspaceMount[],
): Promise<WorkspaceRoot[]> {
  const roots: WorkspaceRoot[] = [];

  // Stored names survive reordering and may differ from the directory basename.
  for (const source of workspaceDirs) {
    if (!isAbsolute(source.path) || unsafePrefix(source.path)) continue;

    try {
      const canonical = await realpath(source.path);
      if (!unsafePrefix(canonical))
        roots.push({name: source.name, path: source.path, canonical});
    } catch {
      // Skip non-existent or inaccessible workspace dirs.
    }
  }

  return roots;
}

function maxBytesForKind(kind: OutboundTelegramMedia['kind']): number {
  if (kind === 'video') return TELEGRAM_MAX_VIDEO_BYTES;
  if (kind === 'audio') return TELEGRAM_MAX_AUDIO_BYTES;

  return TELEGRAM_MAX_DOCUMENT_BYTES;
}

function maxBytesForExtension(ext: string): number {
  if (VIDEO_EXTENSIONS.has(ext)) return TELEGRAM_MAX_VIDEO_BYTES;
  if (AUDIO_EXTENSIONS.has(ext)) return TELEGRAM_MAX_AUDIO_BYTES;

  return TELEGRAM_MAX_DOCUMENT_BYTES;
}

async function resolveWorkspacePath(
  rawPath: string,
  workspaceDirs: readonly WorkspaceMount[],
  allowedRoots: readonly WorkspaceRoot[],
): Promise<string | null> {
  if (allowedRoots.length === 0) return null;

  let path = normalizeCandidatePath(rawPath);
  if (!path || unsafePrefix(path)) return null;
  if (path === '~' || path.startsWith('~/'))
    path = join(homedir(), path.slice(2));

  // As in LocalSandbox.target, relative paths in a multi-folder workspace
  // must name one mount, and can't follow a link into another mount.
  let roots = allowedRoots;

  if (!isAbsolute(path)) {
    if (workspaceDirs.length > 1) {
      const [name, ...rest] = normalize(path).split(sep);
      roots = roots.filter(root => root.name === name);
      path = rest.join(sep);
    }

    const mount = roots[0];
    if (!mount) return null;
    path = resolve(mount.canonical, path);
  } else {
    path = resolve(path);
  }

  const candidate = path;
  if (
    unsafePrefix(candidate) ||
    !roots.some(
      root =>
        isPathInsideDir(candidate, root.path) ||
        isPathInsideDir(candidate, root.canonical),
    )
  )
    return null;

  const real = await realpath(candidate).catch(() => null);

  return real &&
    !unsafePrefix(real) &&
    roots.some(root => isPathInsideDir(real, root.canonical))
    ? real
    : null;
}

async function loadMediaFile(
  rawPath: string,
  workspaceDirs: readonly WorkspaceMount[],
  allowedRoots: readonly WorkspaceRoot[],
): Promise<{
  resolvedPath: string;
  bytes: Uint8Array;
  detected: DetectedMedia;
  mtimeMs: number;
} | null> {
  const normalized = normalizeCandidatePath(rawPath);
  if (!normalized || !MEDIA_EXTENSIONS.has(extname(normalized).toLowerCase()))
    return null;

  const resolvedPath = await resolveWorkspacePath(
    rawPath,
    workspaceDirs,
    allowedRoots,
  );

  if (!resolvedPath) return null;
  const ext = extname(resolvedPath).toLowerCase();
  if (!MEDIA_EXTENSIONS.has(ext)) return null;

  try {
    const info = await stat(resolvedPath);
    if (!info.isFile() || !info.size || info.size > maxBytesForExtension(ext))
      return null;
    const bytes = await readFile(resolvedPath);
    const detected = detectMediaFormat(bytes, ext);

    return detected
      ? {resolvedPath, bytes, detected, mtimeMs: info.mtimeMs}
      : null;
  } catch {
    return null;
  }
}

/**
 * Extracts explicit Markdown links and images (`![alt](path)` / `[label](path)`) from assistant prose,
 * ignoring fenced code blocks and inline backtick code spans that wrap link syntax.
 */
function collectExplicitMarkdownPaths(
  markdown: string,
): Array<{path: string; alt?: string}> {
  const results: Array<{path: string; alt?: string}> = [];

  const withoutCodeExamples = markdown
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/`[^`\n]*\]\([^`\n]*`/g, ' ');

  const mdLinkRe = /!?\[([^\]]*)\]\(([^)\n]+)\)/g;

  for (const match of withoutCodeExamples.matchAll(mdLinkRe)) {
    const alt = match[1]?.trim();
    const target = match[2]?.trim();
    if (!target || target.startsWith('data:')) continue;
    results.push({path: target, ...(alt && {alt})});
  }

  return results;
}

function collectImplicitPathsFromText(
  text: string,
): Array<{path: string; alt?: string}> {
  const results: Array<{path: string; alt?: string}> = [];

  text = text.replace(/```[\s\S]*?```|!?\[[^\]]*\]\([^)\n]+\)/g, ' ');

  // Backticked local media paths: `path/to/file.mp4`
  const backtickRe = new RegExp(
    `\`([^\`\\n]+?\\.${MEDIA_EXT_PATTERN})\``,
    'gi',
  );

  for (const match of text.matchAll(backtickRe)) {
    const found = match[1]?.trim();
    if (found) results.push({path: found});
  }

  // Bare local media paths in the assistant reply
  const pathRe = new RegExp(
    `(?:^|[\\s(\`"'])((?:\\/|\\.\\.?\\/|file:\\/\\/\\/|(?![a-z]+:\\/\\/))[^\\s)\`"']+?\\.${MEDIA_EXT_PATTERN})(?=$|[\\s)\`"',.;:!?])`,
    'gi',
  );

  for (const match of text.matchAll(pathRe)) {
    const found = match[1]?.trim();
    if (found) results.push({path: found});
  }

  return results;
}

function collectDataImagesFromMarkdown(
  markdown: string,
): Array<{bytes: Uint8Array; alt?: string; detected: DetectedImage}> {
  const results: Array<{
    bytes: Uint8Array;
    alt?: string;
    detected: DetectedImage;
  }> = [];

  const dataUrlRe =
    /!\[([^\]]*)\]\((data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+))\)/gi;

  for (const match of markdown.matchAll(dataUrlRe)) {
    const alt = match[1]?.trim();
    const b64 = match[3]?.replace(/\s+/g, '');
    if (!b64) continue;

    try {
      const bytes = Buffer.from(b64, 'base64');
      const detected = detectImageFormat(bytes);
      if (!detected) continue;
      results.push({bytes, ...(alt && {alt}), detected});
    } catch {
      // Skip malformed base64 image.
    }
  }

  return results;
}

/** Inline the kit assets needed outside the app's preview protocol. */
async function standaloneCanvasHtml(
  html: string,
  markup: string,
): Promise<string> {
  const resources = (process as {resourcesPath?: string}).resourcesPath;
  const kitDir = resources ? join(resources, 'kit') : undefined;
  const names = ['inter.woff2'];
  if (/\bmermaid\b/i.test(markup)) names.push('mermaid.js');
  if (/\bdiagram\s*\(/.test(markup)) names.push('elk.js');

  for (const name of names) {
    const asset = await kitAsset(name, kitDir);
    if (!asset) continue;
    const type = asset.type.split(';')[0];
    html = html.replaceAll(
      kitUrl(name),
      `data:${type};base64,${asset.body.toString('base64')}`,
    );
  }

  return html;
}

async function safeRenderPng(
  renderer: HtmlToPngRenderer | undefined,
  html: string,
  options?: HtmlToPngOptions,
): Promise<Uint8Array | null> {
  if (!renderer) return null;

  try {
    const png = await renderer(html, options);
    if (!png || png.byteLength === 0) return null;
    const detected = detectImageFormat(png);
    if (!detected) return null;

    return png;
  } catch {
    return null;
  }
}

interface HtmlPageFile {
  resolvedPath: string;
  bytes: Uint8Array;
}

async function readSavedPage(
  previewsDir: string,
  callId: string,
  file: string,
): Promise<HtmlPageFile | null> {
  const root = await realpath(previewsDir);
  const dir = join(root, previewKey(callId));

  // A saved preview belongs to this call, not a sibling preview.
  if (
    unsafePrefix(root) ||
    !isPathInsideDir(dir, root) ||
    (await realpath(dir)) !== dir
  )
    return null;
  const manifest = await lstat(join(dir, PREVIEW_MANIFEST_NAME)).catch(
    () => null,
  );

  // Legacy raw previews need the same symlink checks as workspace pages.
  if (!manifest) return readRawPage(dir, file);
  if (!manifest.isFile()) return null;
  const asset = await readPreviewCasAsset(dir, file);
  if (!asset || asset.size > TELEGRAM_MAX_DOCUMENT_BYTES) return null;
  const bytes = gunzipSync(asset.gzipped, {
    maxOutputLength: TELEGRAM_MAX_DOCUMENT_BYTES,
  });

  return looksLikeHtml(bytes) ? {resolvedPath: join(dir, file), bytes} : null;
}

async function resolveShowPageDirFile(
  callId: string,
  rawDir: string,
  pageFile: string,
  previewsDir: string | undefined,
  workspaceDirs: readonly WorkspaceMount[],
  allowedRoots: readonly WorkspaceRoot[],
): Promise<HtmlPageFile | null> {
  const normalizedFile = pageFile.trim();
  if (
    unsafePrefix(normalizedFile) ||
    isAbsolute(normalizedFile) ||
    /^[a-z]:/i.test(normalizedFile) ||
    normalizedFile.split(/[\\/]/).includes('..') ||
    !HTML_EXTENSIONS.has(extname(normalizedFile).toLowerCase())
  )
    return null;

  if (previewsDir && isAbsolute(previewsDir) && !unsafePrefix(previewsDir)) {
    const saved = await readSavedPage(
      previewsDir,
      callId,
      normalizedFile,
    ).catch(() => null);

    if (saved) return saved;
  }

  const workspaceDir = await resolveWorkspacePath(
    rawDir,
    workspaceDirs,
    allowedRoots,
  );

  return workspaceDir
    ? readRawPage(workspaceDir, normalizedFile).catch(() => null)
    : null;
}

async function readRawPage(
  dir: string,
  file: string,
): Promise<HtmlPageFile | null> {
  const candidate = resolve(dir, file);
  if (unsafePrefix(candidate) || !isPathInsideDir(candidate, dir)) return null;
  const resolvedPath = await realpath(candidate);
  if (
    unsafePrefix(resolvedPath) ||
    !isPathInsideDir(resolvedPath, dir) ||
    !HTML_EXTENSIONS.has(extname(resolvedPath).toLowerCase())
  )
    return null;
  const info = await stat(resolvedPath);
  if (!info.isFile() || !info.size || info.size > TELEGRAM_MAX_DOCUMENT_BYTES)
    return null;
  const bytes = await readFile(resolvedPath);

  return looksLikeHtml(bytes) ? {resolvedPath, bytes} : null;
}

/**
 * Extracts outbound media from a finished bot turn:
 * 1. `show_page` HTML/SVG diagrams (`html` mode: rendered to PNG when `renderHtmlToPng` is available,
 *    otherwise attached cleanly as `.svg` or `.html` via `sendDocument`) and built HTML pages (`dir` mode:
 *    resolved from the thread's saved preview dir or workspace dir and attached as `.html` via `sendDocument`).
 * 2. `show_view` visual cards/charts (rendered to PNG when `renderHtmlToPng` is available,
 *    otherwise skipped cleanly so the text reply carries the summary without noise).
 * 3. Local image, video, audio, and `.html`/`.htm` files and inline `data:image/...;base64,...` images
 *    created or referenced during the turn.
 */
export async function extractTelegramTurnMedia(
  turnEvents: readonly CoreEvent[],
  replyMarkdown: string,
  options: ExtractTelegramMediaOptions = {},
): Promise<OutboundTelegramMedia[]> {
  const maxItems = options.maxItems ?? MAX_TELEGRAM_MEDIA_PER_TURN;
  if (maxItems <= 0) return [];

  const workspaceDirs = options.workspaceDirs ?? [];
  const turnStartedEvent = turnEvents.findLast(
    (e): e is Extract<CoreEvent, {type: 'turn.started'}> =>
      e.type === 'turn.started',
  );

  const turnStartedAtMs = options.turnStartedAtMs ?? turnStartedEvent?.at;

  const items: OutboundTelegramMedia[] = [];
  const itemsByPath = new Map<string, OutboundTelegramMedia>();
  const seenHashes = new Set<string>();
  const seenPaths = new Set<string>();

  const pushItem = (item: OutboundTelegramMedia): boolean => {
    if (items.length >= maxItems) return false;

    const maxBytes = maxBytesForKind(item.kind);

    if (item.bytes.byteLength === 0 || item.bytes.byteLength > maxBytes) {
      return false;
    }

    const hash = sha256Hex(item.bytes);
    if (seenHashes.has(hash)) return false;
    seenHashes.add(hash);
    items.push(item);

    return true;
  };

  // Track latest tool.started inputs per callId (tool.started may fire twice: streaming + execution).
  const startedByCallId = new Map<string, {tool: string; input: unknown}>();

  for (const event of turnEvents) {
    if (event.type === 'tool.started') {
      const prev = startedByCallId.get(event.callId);
      startedByCallId.set(event.callId, {
        tool: event.tool,
        input: event.input !== undefined ? event.input : prev?.input,
      });
    }
  }

  // Deduplicate show_page calls by group/title (keep the final successful revision in the turn).
  type ExtractedShowPage =
    | {kind: 'html'; title: string; html: string}
    | {
        kind: 'dir';
        callId: string;
        title: string;
        dir: string;
        pages: Array<{file: string; label?: string}>;
      };

  const showPages = new Map<string, ExtractedShowPage>();

  const showViews: Array<{
    title: string;
    meta?: string;
    right?: string;
    status?: {label: string; tone?: 'good' | 'warn' | 'bad'};
    source?: string;
    spec: ViewSpec;
  }> = [];

  interface CandidateMediaPath {
    path: string;
    alt?: string;
    explicit: boolean;
    createdInTurn: boolean;
  }

  const candidatePaths: CandidateMediaPath[] = [];
  const editedRawPaths = new Set<string>();

  for (const event of turnEvents) {
    if (event.type !== 'tool.finished' || !event.ok) continue;
    const call = startedByCallId.get(event.callId);
    if (!call) continue;

    const input =
      call.input && typeof call.input === 'object'
        ? (call.input as Record<string, unknown>)
        : undefined;

    if (call.tool === SHOW_PAGE && input) {
      const title =
        typeof input.title === 'string' && input.title.trim()
          ? input.title.trim()
          : 'Diagram';

      const group =
        typeof input.group === 'string' && input.group.trim()
          ? input.group.trim()
          : title;

      if (typeof input.html === 'string' && input.html.trim()) {
        showPages.set(group, {kind: 'html', title, html: input.html});
      } else if (typeof input.dir === 'string' && input.dir.trim()) {
        const rawPages = Array.isArray(input.pages) ? input.pages : [];
        const pages: Array<{file: string; label?: string}> = [];

        for (const entry of rawPages) {
          if (
            entry &&
            typeof entry === 'object' &&
            typeof (entry as {file?: unknown}).file === 'string' &&
            (entry as {file: string}).file.trim()
          ) {
            const label =
              typeof (entry as {label?: unknown}).label === 'string' &&
              (entry as {label: string}).label.trim()
                ? (entry as {label: string}).label.trim()
                : undefined;

            pages.push({
              file: (entry as {file: string}).file.trim(),
              ...(label && {label}),
            });
          }
        }

        if (pages.length === 0) {
          pages.push({file: 'index.html'});
        }

        showPages.set(group, {
          kind: 'dir',
          callId: event.callId,
          title,
          dir: input.dir.trim(),
          pages,
        });
      }

      continue;
    }

    if (call.tool === SHOW_VIEW && input) {
      const checked = checkView(input.spec);

      if (checked.ok && isVisualViewSpec(checked.spec)) {
        const title =
          typeof input.title === 'string' && input.title.trim()
            ? input.title.trim()
            : 'Summary';

        const statusRaw = input.status as
          | {label?: unknown; tone?: unknown}
          | undefined;

        const statusTone: 'good' | 'warn' | 'bad' | undefined =
          statusRaw?.tone === 'good' ||
          statusRaw?.tone === 'warn' ||
          statusRaw?.tone === 'bad'
            ? statusRaw.tone
            : undefined;

        const status:
          | {label: string; tone?: 'good' | 'warn' | 'bad'}
          | undefined =
          statusRaw && typeof statusRaw.label === 'string'
            ? {
                label: statusRaw.label,
                ...(statusTone && {tone: statusTone}),
              }
            : undefined;

        showViews.push({
          title,
          ...(typeof input.meta === 'string' && {meta: input.meta}),
          ...(typeof input.right === 'string' && {right: input.right}),
          ...(status && {status}),
          ...(typeof input.source === 'string' && {source: input.source}),
          spec: checked.spec,
        });
      }

      continue;
    }

    // Tool output and summaries can contain unrelated private paths. Only the
    // built-in writer's successful destination identifies a new attachment.
    if (typeof input?.path !== 'string') continue;

    if (call.tool === 'write_file') {
      candidatePaths.push({
        path: input.path,
        explicit: false,
        createdInTurn: true,
      });
    } else if (call.tool === 'edit_file' || call.tool === 'multi_edit') {
      editedRawPaths.add(input.path);
    }
  }

  let cachedAllowedRoots: WorkspaceRoot[] | undefined;

  const getAllowedRoots = async (): Promise<WorkspaceRoot[]> => {
    if (!cachedAllowedRoots) {
      cachedAllowedRoots = await resolveAllowedRoots(workspaceDirs);
    }

    return cachedAllowedRoots;
  };

  // 1. Render or attach `show_page` diagrams/pages.
  for (const page of showPages.values()) {
    if (items.length >= maxItems) break;

    const slug = slugifyFilename(page.title, 'diagram');

    if (page.kind === 'dir') {
      const allowedRoots = await getAllowedRoots();
      const multiple = page.pages.length > 1;

      for (const subpage of page.pages) {
        if (items.length >= maxItems) break;

        const loaded = await resolveShowPageDirFile(
          page.callId,
          page.dir,
          subpage.file,
          options.previewsDir,
          workspaceDirs,
          allowedRoots,
        );

        if (!loaded || seenPaths.has(loaded.resolvedPath)) continue;
        seenPaths.add(loaded.resolvedPath);

        const subSlug = multiple
          ? `${slug}-${slugifyFilename(
              subpage.label ?? basename(subpage.file, extname(subpage.file)),
              'page',
            )}`
          : slug;

        pushItem({
          kind: 'document',
          bytes: loaded.bytes,
          filename: `${subSlug}.html`,
          contentType: 'text/html; charset=utf-8',
          caption:
            multiple && subpage.label
              ? `${page.title} — ${subpage.label}`
              : page.title,
        });
      }

      continue;
    }

    const standaloneSvg = extractStandaloneSvg(page.html);
    const fullHtml = standaloneSvg
      ? wrapSvgForPngRender(page.title, standaloneSvg)
      : canvasDocument(page.title, page.html);

    // The screenshot renderer disables scripts. Check the original markup,
    // not canvasDocument's injected scripts, so static pages still get PNGs.
    const dynamic = /<script\b|<canvas\b|\bmermaid\b|\bcanvas\s*\./i.test(
      page.html,
    );

    const png = dynamic
      ? null
      : await safeRenderPng(options.renderHtmlToPng, fullHtml, {
          width: 960,
        });

    if (png) {
      pushItem({
        kind: png.byteLength > TELEGRAM_MAX_PHOTO_BYTES ? 'document' : 'photo',
        bytes: png,
        filename: `${slug}.png`,
        contentType: 'image/png',
        caption: page.title,
      });

      continue;
    }

    // Graceful no-renderer fallback: send standalone SVG or self-contained HTML as a document.
    if (standaloneSvg) {
      pushItem({
        kind: 'document',
        bytes: Buffer.from(standaloneSvg, 'utf8'),
        filename: `${slug}.svg`,
        contentType: 'image/svg+xml',
        caption: page.title,
      });
    } else {
      pushItem({
        kind: 'document',
        bytes: Buffer.from(
          await standaloneCanvasHtml(fullHtml, page.html),
          'utf8',
        ),
        filename: `${slug}.html`,
        contentType: 'text/html; charset=utf-8',
        caption: page.title,
      });
    }
  }

  // 2. Render `show_view` cards/charts when a headless PNG renderer is available.
  if (options.renderHtmlToPng) {
    for (const view of showViews) {
      if (items.length >= maxItems) break;

      const html = renderViewSpecToHtml(view);
      const png = await safeRenderPng(options.renderHtmlToPng, html, {
        width: 680,
      });

      if (png) {
        const slug = slugifyFilename(view.title, 'view');
        pushItem({
          kind:
            png.byteLength > TELEGRAM_MAX_PHOTO_BYTES ? 'document' : 'photo',
          bytes: png,
          filename: `${slug}.png`,
          contentType: 'image/png',
          caption: view.title,
        });
      }
    }
  }

  // 3. Inline `data:image/...;base64,...` images in the assistant reply.
  for (const inline of collectDataImagesFromMarkdown(replyMarkdown)) {
    if (items.length >= maxItems) break;

    const slug = slugifyFilename(inline.alt ?? 'image', 'image');
    pushItem({
      kind: inline.detected.kind,
      bytes: inline.bytes,
      filename: `${slug}.${inline.detected.ext}`,
      contentType: inline.detected.contentType,
      ...(inline.alt && {caption: inline.alt}),
    });
  }

  // 4. Local image, video, audio, and HTML files explicitly linked in the reply or newly generated during the turn.
  for (const found of collectExplicitMarkdownPaths(replyMarkdown)) {
    candidatePaths.push({
      ...found,
      explicit: true,
      createdInTurn: false,
    });
  }

  if (turnStartedAtMs !== undefined && Number.isFinite(turnStartedAtMs)) {
    for (const {path} of collectImplicitPathsFromText(replyMarkdown)) {
      candidatePaths.push({path, explicit: false, createdInTurn: false});
    }
  }

  if (candidatePaths.length > 0 && items.length < maxItems) {
    const allowedRoots = await getAllowedRoots();
    const editedResolvedPaths = new Set<string>();

    for (const rawEdited of editedRawPaths) {
      const resolvedEdited = await resolveWorkspacePath(
        rawEdited,
        workspaceDirs,
        allowedRoots,
      );

      if (resolvedEdited) {
        editedResolvedPaths.add(resolvedEdited);
      }
    }

    for (const candidate of candidatePaths) {
      if (items.length >= maxItems && !candidate.explicit) continue;

      const loaded = await loadMediaFile(
        candidate.path,
        workspaceDirs,
        allowedRoots,
      );

      if (!loaded) continue;

      if (seenPaths.has(loaded.resolvedPath)) {
        const existing = itemsByPath.get(loaded.resolvedPath);

        if (existing && candidate.explicit) {
          existing.explicit = true;

          if (!existing.caption && candidate.alt) {
            existing.caption = candidate.alt;
          }
        }

        continue;
      }

      if (items.length >= maxItems) continue;

      if (!candidate.explicit && !candidate.createdInTurn) {
        if (editedResolvedPaths.has(loaded.resolvedPath)) continue;

        if (
          turnStartedAtMs === undefined ||
          loaded.mtimeMs < turnStartedAtMs - IMPLICIT_MEDIA_MTIME_SLACK_MS
        )
          continue;

        const prevMtime = options.previouslySentFiles?.get(loaded.resolvedPath);

        if (prevMtime !== undefined && loaded.mtimeMs <= prevMtime) {
          continue;
        }
      }

      seenPaths.add(loaded.resolvedPath);

      const item: OutboundTelegramMedia = {
        kind: loaded.detected.kind,
        bytes: loaded.bytes,
        filename: basename(loaded.resolvedPath),
        contentType: loaded.detected.contentType,
        sourcePath: loaded.resolvedPath,
        sourceMtimeMs: loaded.mtimeMs,
        ...(candidate.explicit && {explicit: true}),
        ...(candidate.alt && {caption: candidate.alt}),
      };

      if (pushItem(item)) {
        itemsByPath.set(loaded.resolvedPath, item);
      }
    }
  }

  return items;
}
