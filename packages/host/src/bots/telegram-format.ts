/**
 * Converts assistant Markdown into Telegram-safe HTML (`parse_mode: 'HTML'`),
 * splits long HTML messages under Telegram's 4096-character limit without breaking
 * open HTML tags or code blocks, and extracts compact inline keyboard URL buttons.
 */

const TELEGRAM_HTML_MAX_LENGTH = 4096;
const MAX_INLINE_LINK_BUTTONS = 3;
const MAX_BUTTON_LABEL_LENGTH = 40;

export type TelegramInlineKeyboardButton =
  | {text: string; url: string}
  | {text: string; callback_data: string};

/** Escapes HTML special characters for safe inclusion in Telegram HTML text or attributes. */
export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(url: string): string {
  return escapeTelegramHtml(url).replace(/"/g, '&quot;');
}

function isSafeLinkUrl(url: string): boolean {
  return /^(?:https?:|tg:|mailto:)/i.test(url.trim());
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/**
 * Extracts up to 3 deduplicated external `http(s)` links from Markdown `[label](url)` syntax
 * so replies with named links can optionally offer quick-open inline keyboard URL buttons.
 */
export function extractTelegramLinkButtons(
  markdown: string,
): TelegramInlineKeyboardButton[][] | undefined {
  // Strip fenced code blocks and inline code so code examples never become buttons.
  const withoutCode = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '');

  const seen = new Set<string>();
  const buttons: TelegramInlineKeyboardButton[] = [];
  const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;

  for (const match of withoutCode.matchAll(linkRe)) {
    const rawLabel = match[1]?.trim();
    const rawUrl = match[2]?.trim();
    if (!rawLabel || !rawUrl || !isHttpUrl(rawUrl)) continue;
    if (seen.has(rawUrl)) continue;

    seen.add(rawUrl);

    const cleanLabel = rawLabel.replace(/[*_`~|]/g, '').trim();
    if (!cleanLabel) continue;

    const text =
      cleanLabel.length > MAX_BUTTON_LABEL_LENGTH
        ? `${cleanLabel.slice(0, MAX_BUTTON_LABEL_LENGTH - 1)}…`
        : cleanLabel;

    buttons.push({text, url: rawUrl});
    if (buttons.length >= MAX_INLINE_LINK_BUTTONS) break;
  }

  if (buttons.length === 0) return undefined;

  // Arrange up to 2 buttons per row for comfortable mobile tapping.
  const rows: TelegramInlineKeyboardButton[][] = [];

  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  return rows;
}

/** Formats inline Markdown (code, links, bold, underline, italic, strikethrough, spoilers) to Telegram HTML. */
function formatInline(text: string): string {
  const placeholders: string[] = [];

  // Only expand tokens we generated, even if the input contains literal placeholders.
  let nonce = 0;
  while (text.includes(`\uE000TGPH${nonce}:`)) nonce += 1;
  const prefix = `\uE000TGPH${nonce}:`;
  const token = new RegExp(`${prefix}(\\d+)\uE001`, 'g');
  const restore = (value: string): string =>
    value.replace(token, (_m, idx: string) => placeholders[Number(idx)] ?? '');

  const stash = (html: string): string => {
    const idx = placeholders.length;
    placeholders.push(html);

    return `${prefix}${idx}\uE001`;
  };

  // 1. Stash inline code spans first so their contents are never formatted.
  let out = text.replace(/`([^`\n]+)`/g, (_m, code: string) =>
    stash(`<code>${escapeTelegramHtml(code)}</code>`),
  );

  // 2. Stash Markdown links `[label](url)` before escaping or emphasis parsing.
  out = out.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_m, label: string, url: string) => {
      const cleanUrl = url
        .trim()
        .replace(token, (_match, idx: string) =>
          telegramHtmlToText(placeholders[Number(idx)] ?? ''),
        );

      const content = restore(formatInlinePlain(label));

      if (!isSafeLinkUrl(cleanUrl)) {
        return stash(content);
      }

      return stash(`<a href="${escapeHtmlAttr(cleanUrl)}">${content}</a>`);
    },
  );

  // 3. Preserve explicit `<u>...</u>` underline tags written directly in Markdown.
  out = out.replace(/<u>([\s\S]*?)<\/u>/gi, (_m, inner: string) =>
    stash(`<u>${restore(formatInlinePlain(inner))}</u>`),
  );

  // 4. Escape all remaining raw HTML characters.
  out = escapeTelegramHtml(out);

  // 5. Apply inline formatting on escaped text.
  out = applyInlineMarks(out);

  // Nested fragments were resolved before stashing, so one pass suffices.
  return restore(out);
}

function formatInlinePlain(text: string): string {
  return applyInlineMarks(escapeTelegramHtml(text));
}

function applyInlineMarks(escaped: string): string {
  let out = escaped;

  // Spoilers: ||secret||
  out = out.replace(/\|\|([^\n|]+?)\|\|/g, '<tg-spoiler>$1</tg-spoiler>');

  // Bold: **text**
  out = out.replace(/\*\*([^\n*]+?)\*\*/g, '<b>$1</b>');

  // Underline: __text__
  out = out.replace(/__([^\n_]+?)__/g, '<u>$1</u>');

  // Strikethrough: ~~text~~
  out = out.replace(/~~([^\n~]+?)~~/g, '<s>$1</s>');

  // Italic: *text* (avoid matching stray spaces)
  out = out.replace(
    /(^|[\s([{"'])(\*)([^\s*](?:[^\n*]*?[^\s*])?)\2(?=[\s)\]}.,!?;:'"<>]|$)/g,
    '$1<i>$3</i>',
  );

  // Italic: _text_ (word-boundary guarded so snake_case identifiers stay intact)
  out = out.replace(
    /(^|[\s([{"'])_([^\s_](?:[^\n_]*?[^\s_])?)_(?=[\s)\]}.,!?;:'"<>]|$)/g,
    '$1<i>$2</i>',
  );

  return out;
}

/**
 * Converts Markdown into Telegram-compatible HTML (`parse_mode: 'HTML'`).
 * Supports headings, bold, italic, underline, strikethrough, spoilers, inline code,
 * fenced code blocks with optional language class, links, blockquotes, and bullet lists.
 */
export function markdownToTelegramHtml(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';

  const lines = normalized.split('\n');
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Fenced code block: ```lang ... ```
    const fenceMatch = /^```([A-Za-z0-9_+-]*)\s*$/.exec(line.trim());

    if (fenceMatch) {
      const lang = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i += 1;

      while (i < lines.length && !/^```\s*$/.test((lines[i] ?? '').trim())) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }

      if (i < lines.length) i += 1; // skip closing fence

      const escapedCode = escapeTelegramHtml(codeLines.join('\n'));
      const block = lang
        ? `<pre><code class="language-${escapeHtmlAttr(lang)}">${escapedCode}</code></pre>`
        : `<pre>${escapedCode}</pre>`;

      blocks.push(block);
      continue;
    }

    // Blockquote: consecutive lines starting with `>`
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];

      while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? '')) {
        const content = (lines[i] ?? '').replace(/^\s*>\s?/, '');
        quoteLines.push(formatInline(content));
        i += 1;
      }

      blocks.push(`<blockquote>${quoteLines.join('\n')}</blockquote>`);
      continue;
    }

    // Headings: # Title -> <b>Title</b>
    const headingMatch = /^\s*#{1,6}\s+(.+?)\s*#*$/.exec(line);

    if (headingMatch) {
      blocks.push(`<b>${formatInline(headingMatch[1] ?? '')}</b>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push('———');
      i += 1;
      continue;
    }

    // Unordered list item -> clean mobile bullet
    const bulletMatch = /^(\s*)[-*+]\s+(.+)$/.exec(line);

    if (bulletMatch) {
      const indent = (bulletMatch[1] ?? '').length >= 2 ? '  ' : '';
      blocks.push(`${indent}• ${formatInline(bulletMatch[2] ?? '')}`);
      i += 1;
      continue;
    }

    // Regular line (including blank lines and ordered lists)
    blocks.push(line.trim() === '' ? '' : formatInline(line));
    i += 1;
  }

  return blocks.join('\n');
}

interface OpenTag {
  name: string;
  openTag: string;
}

type HtmlToken =
  | {kind: 'open'; raw: string; name: string}
  | {kind: 'close'; raw: string; name: string}
  | {kind: 'text'; raw: string};

function tokenizeTelegramHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  const tagRe = /<\/?([a-z][a-z0-9-]*)(?:\s[^>]*)?>/gi;
  let lastIndex = 0;

  for (const match of html.matchAll(tagRe)) {
    const idx = match.index ?? 0;

    if (idx > lastIndex) {
      tokens.push({kind: 'text', raw: html.slice(lastIndex, idx)});
    }

    const raw = match[0];
    const name = (match[1] ?? '').toLowerCase();

    if (raw.startsWith('</')) {
      tokens.push({kind: 'close', raw, name});
    } else {
      tokens.push({kind: 'open', raw, name});
    }

    lastIndex = idx + raw.length;
  }

  if (lastIndex < html.length) {
    tokens.push({kind: 'text', raw: html.slice(lastIndex)});
  }

  return tokens;
}

/** Convert one rendered chunk to plain text without interpreting escaped code as HTML. */
export function telegramHtmlToText(html: string): string {
  let text = '';
  let href = '';
  let labelStart = 0;

  for (const token of tokenizeTelegramHtml(html)) {
    if (token.kind === 'text') {
      text += token.raw;
    } else if (token.name === 'a') {
      if (token.kind === 'open') {
        href = /href="([^"]*)"/.exec(token.raw)?.[1] ?? '';
        labelStart = text.length;
      } else if (href && text.slice(labelStart) !== href) {
        text += ` (${href})`;
      }
    }
  }

  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/** Splits a plain HTML-escaped text token into atomic units (entities stay whole). */
function splitTextAtoms(text: string): string[] {
  const atoms: string[] = [];
  const entityRe = /&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi;
  let last = 0;

  for (const match of text.matchAll(entityRe)) {
    const idx = match.index ?? 0;

    for (let j = last; j < idx; j += 1) {
      atoms.push(text[j] ?? '');
    }

    atoms.push(match[0]);
    last = idx + match[0].length;
  }

  for (let j = last; j < text.length; j += 1) {
    atoms.push(text[j] ?? '');
  }

  return atoms;
}

function closingTagsFor(stack: readonly OpenTag[]): string {
  let out = '';

  for (let i = stack.length - 1; i >= 0; i -= 1) {
    out += `</${stack[i]?.name ?? ''}>`;
  }

  return out;
}

function openingTagsFor(stack: readonly OpenTag[]): string {
  return stack.map(t => t.openTag).join('');
}

function popMatchingTag(stack: OpenTag[], name: string): void {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i]?.name === name) {
      stack.splice(i, 1);

      return;
    }
  }
}

/**
 * Splits a Telegram HTML string into chunks of at most `maxLen` characters while keeping
 * every HTML tag, entity, and `<pre><code>` block properly closed and reopened across chunks.
 */
export function chunkTelegramHtml(
  html: string,
  maxLen = TELEGRAM_HTML_MAX_LENGTH,
): string[] {
  const trimmed = html.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const tokens = tokenizeTelegramHtml(trimmed);
  const chunks: string[] = [];
  const stack: OpenTag[] = [];
  let current = '';
  let lastBreakIdx = -1;
  let lastBreakStack: OpenTag[] = [];

  const inPre = (tags: OpenTag[]): boolean => tags.some(t => t.name === 'pre');

  const flush = (useBreakPoint: boolean): void => {
    if (useBreakPoint && lastBreakIdx > 0) {
      const preserve = inPre(lastBreakStack);
      const before = current.slice(0, lastBreakIdx);
      const after = current.slice(lastBreakIdx);
      const head = preserve ? before : before.trimEnd();
      const tail = preserve ? after : after.trimStart();

      if (head) {
        chunks.push(head + closingTagsFor(lastBreakStack));
      }

      current = openingTagsFor(lastBreakStack) + tail;
      lastBreakIdx = -1;
      lastBreakStack = [];

      return;
    }

    const closing = closingTagsFor(stack);
    const finalized = inPre(stack) ? current : current.trimEnd();

    if (finalized) {
      chunks.push(finalized + closing);
    }

    current = openingTagsFor(stack);
    lastBreakIdx = -1;
    lastBreakStack = [];
  };

  const makeRoom = (extra: number): boolean => {
    const needsSplit = (): boolean =>
      current.length + extra > maxLen &&
      current.length > openingTagsFor(stack).length;

    if (!needsSplit()) return false;

    // Prefer a complete line in preformatted blocks, even near the start.
    flush(inPre(lastBreakStack) || lastBreakIdx >= Math.floor(maxLen * 0.4));
    if (needsSplit()) flush(false);

    return true;
  };

  for (const token of tokens) {
    if (token.kind === 'open') {
      const nextStack = [...stack, {name: token.name, openTag: token.raw}];
      makeRoom(token.raw.length + closingTagsFor(nextStack).length);

      current += token.raw;
      stack.push({name: token.name, openTag: token.raw});
      continue;
    }

    if (token.kind === 'close') {
      current += token.raw;
      popMatchingTag(stack, token.name);
      continue;
    }

    // Text token: append atom by atom (keeping HTML entities intact)
    const atoms = splitTextAtoms(token.raw);

    const preserve = inPre(stack);
    const closeLen = closingTagsFor(stack).length;

    for (const atom of atoms) {
      const split = makeRoom(atom.length + closeLen);
      if (split && !preserve && (atom === ' ' || atom === '\n')) continue;

      current += atom;

      if (atom === '\n' || (!preserve && atom === ' ')) {
        lastBreakIdx = current.length;
        lastBreakStack = [...stack];
      }
    }
  }

  const remaining = current.trim();
  if (remaining) chunks.push(remaining + closingTagsFor(stack));

  return chunks;
}
