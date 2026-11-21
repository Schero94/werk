/**
 * Just enough of the shell's quoting rules to tell what a command line runs: which commands it chains, and whether it
 * uses features (redirects, substitution, subshells, background jobs) that could hide another command. Quoted text is
 * only data, so `rg "isPending\("` or `grep '$foo'` is one plain command; `$` and backticks inside double quotes still
 * expand, so `"$(rm x)"` is not.
 */
export interface Scan {
  /** The commands in the chain, as written (quotes kept), with whitespace outside quotes collapsed. */
  parts: string[];
  /** Redirects, substitution, subshells or background jobs appear outside single quotes. */
  unsafe: boolean;
}

// Redirects that only discard or merge output, e.g. `2>/dev/null` or `2>&1`: they write nothing, so they're dropped.
const HARMLESS_REDIRECT =
  /(?:[12&]?>>?[ \t]*\/dev\/null|[12]>&[12])(?=[\s;&|]|$)/y;

export function scanCommand(cmd: string): Scan {
  const parts: string[] = [];
  let unsafe = false;
  let cur = '';
  let space = false;

  const add = (s: string) => {
    if (space && cur) cur += ' ';
    space = false;
    cur += s;
  };

  const end = () => {
    parts.push(cur);
    cur = '';
    space = false;
  };

  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i] ?? '';
    const redirect = harmlessRedirect(cmd, i);

    if (redirect) {
      i += redirect - 1;
      space = true;
    } else if (c === "'" || c === '"') {
      const quoted = readQuoted(cmd, i);
      unsafe ||= quoted.unsafe;
      add(cmd.slice(i, quoted.end + 1));
      i = quoted.end;
    } else if (c === '\\') {
      const next = cmd[i + 1];
      if (next === '\n') space = true;
      else add(next === undefined ? c : c + next);
      i++;
    } else if (cmd.startsWith('&&', i) || cmd.startsWith('||', i)) {
      end();
      i++;
    } else if (c === ';' || c === '|' || c === '\n') {
      end();
    } else if ('<>`$()&'.includes(c)) {
      unsafe = true;
      add(c);
    } else if (/\s/.test(c)) {
      space = true;
    } else {
      add(c);
    }
  }

  parts.push(cur);

  return {parts, unsafe};
}

/** The length of a redirect to /dev/null (or between stdout and stderr) starting at `i`, or 0. */
function harmlessRedirect(cmd: string, i: number): number {
  const c = cmd[i];
  const wordStart = i === 0 || /[\s;&|]/.test(cmd[i - 1] ?? '');
  if (c !== '>' && c !== '&' && !(wordStart && (c === '1' || c === '2')))
    return 0;

  HARMLESS_REDIRECT.lastIndex = i;

  return HARMLESS_REDIRECT.exec(cmd)?.[0].length ?? 0;
}

/**
 * The quoted text opening at `i`: where its closing quote is (the end of `cmd` when there's none, which is unsafe), and
 * whether it expands anything (`$` or a backtick inside double quotes).
 */
function readQuoted(cmd: string, i: number): {end: number; unsafe: boolean} {
  const quote = cmd[i];
  let unsafe = false;

  for (let j = i + 1; j < cmd.length; j++) {
    const c = cmd[j];

    if (c === quote) return {end: j, unsafe};
    if (quote === "'") continue;
    if (c === '\\') j++;
    else if (c === '$' || c === '`') unsafe = true;
  }

  return {end: cmd.length - 1, unsafe: true};
}

/** One character of a word, and whether quotes or a backslash made it literal (so it takes no part in brace expansion). */
interface Char {
  c: string;
  literal: boolean;
}

/**
 * The words of one command as the program receives them, quotes and escapes removed and braces expanded:
 * `rg 'a b' x` → rg, a b, x; `ls {a,b}.ts` → ls, a.ts, b.ts. Expanding braces matters: `find . {-delete,}` hands find
 * a `-delete` that appears nowhere in the text.
 */
export function shellWords(cmd: string): string[] {
  const out: Char[][] = [];
  let word: Char[] = [];
  let has = false;
  let quote: "'" | '"' | null = null;
  const lit = (c = '') => word.push({c, literal: true});

  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i] ?? '';

    if (quote === "'") {
      if (c === "'") quote = null;
      else lit(c);
    } else if (quote === '"') {
      if (c === '\\' && '$`"\\'.includes(cmd[i + 1] ?? 'x')) lit(cmd[++i]);
      else if (c === '\\' && cmd[i + 1] === '\n') i++;
      else if (c === '"') quote = null;
      else lit(c);
    } else if (c === '\\') {
      if (cmd[i + 1] !== '\n' && i + 1 < cmd.length) lit(cmd[i + 1]);
      i++;
      has = true;
    } else if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has) out.push(word);
      word = [];
      has = false;
    } else {
      word.push({c, literal: false});
      has = true;
    }
  }

  if (has) out.push(word);

  return out.flatMap(w => expandBraces(w).map(cs => cs.map(x => x.c).join('')));
}

// More words than this from one brace range and it's left as written; a range only yields numbers or single letters.
const MAX_RANGE = 1000;

/** A word with its first brace group expanded, as the shell does, recursively: `a{b,c{d,e}}` → ab, acd, ace. */
function expandBraces(word: Char[]): Char[][] {
  for (let open = 0; open < word.length; open++) {
    if (!isBrace(word[open], '{')) continue;
    const group = braceGroup(word, open);
    if (!group) continue;

    const before = word.slice(0, open);
    const after = word.slice(group.close + 1);

    return group.alternatives.flatMap(alt =>
      expandBraces([...before, ...alt, ...after]),
    );
  }

  return [word];
}

const isBrace = (ch: Char | undefined, c: string) =>
  ch !== undefined && !ch.literal && ch.c === c;

/**
 * The brace group opening at `open`, as its alternatives: comma lists like `{a,b}` and ranges like `{1..3}` or
 * `{a..e}`. Null when there's no closing brace, or it holds neither (the shell leaves `{}` and `{a}` as written).
 */
function braceGroup(
  word: Char[],
  open: number,
): {close: number; alternatives: Char[][]} | null {
  const alternatives: Char[][] = [];
  let start = open + 1;
  let depth = 0;

  for (let i = open + 1; i < word.length; i++) {
    if (isBrace(word[i], '{')) depth++;
    else if (isBrace(word[i], '}') && depth > 0) depth--;
    else if (isBrace(word[i], ',') && depth === 0) {
      alternatives.push(word.slice(start, i));
      start = i + 1;
    } else if (isBrace(word[i], '}')) {
      const last = word.slice(start, i);

      if (alternatives.length)
        return {close: i, alternatives: [...alternatives, last]};
      const range = braceRange(last.map(x => x.c).join(''));

      return range && {close: i, alternatives: range};
    }
  }

  return null;
}

/** `1..5`, `5..1..2` or `a..e` as the words it stands for. */
function braceRange(body: string): Char[][] | null {
  const m = /^(-?\d+|[^.])\.\.(-?\d+|[^.])(?:\.\.(-?\d+))?$/.exec(body);
  if (!m) return null;
  const [, from = '', to = '', by] = m;
  const numeric = /\d/.test(from) && /\d/.test(to);
  const a = numeric ? Number(from) : from.codePointAt(0);
  const b = numeric ? Number(to) : to.codePointAt(0);
  if (a === undefined || b === undefined) return null;
  const step = Math.abs(Number(by ?? 1)) || 1;
  if (Math.abs(b - a) / step > MAX_RANGE) return null;

  const out: Char[][] = [];

  for (let n = a; a <= b ? n <= b : n >= b; n += a <= b ? step : -step) {
    const s = numeric ? String(n) : String.fromCodePoint(n);
    out.push([...s].map(c => ({c, literal: true})));
  }

  return out;
}
