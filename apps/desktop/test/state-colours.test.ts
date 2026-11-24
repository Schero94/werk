import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative} from 'node:path';
import {test} from 'node:test';

/*
 * Hover, focus, open and selected fills must use the state tokens: bg-floor-hover for hover and focus, bg-selected for
 * selected, pressed and open. The surface tokens (and shadcn's `muted`, which the n8n theme points at surface-card) sit
 * a few percent from the floor and the cards in dark mode, so a state painted with them all but disappears.
 */

const root = join(import.meta.dirname, '../src/renderer/src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) return sourceFiles(path);

    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

/** Variants that mean the element is being pointed at, focused, opened, pressed or selected. */
const STATE =
  /(?:^|:)(?:group-|peer-)?(?:hover|focus|focus-visible|focus-within|active|open|aria-expanded|aria-pressed|aria-selected|aria-checked|aria-current|data-popup-open|data-highlighted|data-selected|data-active|data-open|data-pressed|data-checked|has-data-popup-open|data-\[[^\]]+\]|aria-\[[^\]]+\])(?:\/\w+)?(?=:)/;

const FAINT = /^bg-(?:muted|surface|surface-card|surface-soft)(?:\/[\d.]+)?$/;

/**
 * A `dark:` state fill is a second rule tailwind-merge keeps beside the caller's own `hover:bg-*`, and it wins in
 * dark mode. Allowed only where nobody overrides it: the destructive button's own tint.
 */
const DARK_STATE_ALLOWED = new Set(['dark:hover:bg-destructive/30']);

function classTokens(source: string): {token: string; line: number}[] {
  return source.split('\n').flatMap((text, i) =>
    [...text.matchAll(/[^\s"'`{}(),]+:bg-[^\s"'`{}(),]+/g)].map(m => ({
      token: m[0],
      line: i + 1,
    })),
  );
}

test('state fills use the state tokens, not surface or muted', () => {
  const offenders: string[] = [];

  for (const file of sourceFiles(root)) {
    for (const {token, line} of classTokens(readFileSync(file, 'utf8'))) {
      const at = token.lastIndexOf(':');
      const variants = token.slice(0, at);
      const utility = token.slice(at + 1);

      if (FAINT.test(utility) && STATE.test(`:${variants}:`))
        offenders.push(`${relative(root, file)}:${line} ${token}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'Use bg-floor-hover for hover/focus and bg-selected for selected/open',
  );
});

test('no dark-only state fills that override callers', () => {
  const offenders: string[] = [];

  for (const file of sourceFiles(root)) {
    for (const {token, line} of classTokens(readFileSync(file, 'utf8'))) {
      if (!token.startsWith('dark:') || DARK_STATE_ALLOWED.has(token)) continue;

      const variants = token.slice(0, token.lastIndexOf(':'));

      if (
        /(?:^|:)(?:hover|focus|focus-visible|aria-expanded|data-popup-open)(?=:|$)/.test(
          variants.slice(5),
        )
      )
        offenders.push(`${relative(root, file)}:${line} ${token}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'The state tokens already differ per theme; drop the dark: variant',
  );
});
