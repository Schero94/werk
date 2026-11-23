/**
 * Text for generated threads: commands, their output, file contents, prose. Shaped on real threads (see
 * seed-heavy.ts for the figures), deterministic for a given seed, and free of anyone's real data.
 */

/** A seeded random source, so the same seed always makes the same data folder. */
export class Rand {
  private s: number;

  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }

  /** In [0, 1). mulberry32. */
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }

  /** Picks by weight: `{a: 3, b: 1}` gives a three times as often as b. */
  weighted<K extends string>(weights: Readonly<Record<K, number>>): K {
    const entries = Object.entries(weights) as [K, number][];
    let r = this.next() * entries.reduce((sum, [, w]) => sum + w, 0);

    for (const [k, w] of entries) if ((r -= w) < 0) return k;

    return entries.at(-1)![0];
  }

  /**
   * A size with a long tail, like real tool output: half under `median`, one in ten over ten times it, capped at
   * `max`. Log-normal.
   */
  tail(median: number, max: number): number {
    const u = Math.max(this.next(), 1e-9);
    const v = this.next();
    const normal = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);

    return Math.min(
      max,
      Math.max(1, Math.round(median * Math.exp(1.8 * normal))),
    );
  }

  id(
    length: number,
    alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789',
  ): string {
    let out = '';
    for (let i = 0; i < length; i++)
      out += alphabet[Math.floor(this.next() * alphabet.length)];

    return out;
  }

  uuid(): string {
    const h = this.id(32, '0123456789abcdef');

    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }

  /** A tool call id like Anthropic's. */
  callId(): string {
    return `toolu_01${this.id(22, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789')}`;
  }
}

const WORDS =
  'the a thread turn host window event queue store save load export index cache render list row file folder path model tool call output command job memory step context history token limit batch patch diff commit branch worktree project agent session stream chunk buffer parse merge sort filter map reduce config flag server process port socket request response timeout retry error state update view panel sidebar transcript composer card page'.split(
    ' ',
  );

const DIRS = [
  'packages/core/src/control/loop',
  'packages/core/src/intelligence/memory',
  'packages/host/src/threads',
  'packages/host/src/stores/workspace',
  'packages/host/src/data/pg',
  'apps/desktop/src/renderer/src/features/transcript',
  'apps/desktop/src/renderer/src/features/sidebar',
  'apps/desktop/src/main',
  'packages/protocol/src',
];

const NAMES = [
  'thread-registry',
  'turn-runtime',
  'event-batcher',
  'live-output',
  'recall',
  'observer',
  'workspace-records',
  'thread-log',
  'pg-storage',
  'tool-row',
  'command-terminal',
  'session',
  'history',
  'jobs',
  'run-command',
];

export function words(r: Rand, n: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(r.pick(WORDS));

  return out.join(' ');
}

export function sentence(r: Rand): string {
  const s = words(r, r.int(6, 18));

  return s[0]!.toUpperCase() + s.slice(1) + '.';
}

export function paragraph(r: Rand, sentences = r.int(2, 6)): string {
  return Array.from({length: sentences}, () => sentence(r)).join(' ');
}

export function filePath(r: Rand): string {
  return `${r.pick(DIRS)}/${r.pick(NAMES)}.${r.pick(['ts', 'ts', 'tsx', 'test.ts'])}`;
}

/** An answer in the shape agents write: an outcome line, a few paragraphs, maybe a list and a code span. */
export function markdownAnswer(r: Rand, size: number): string {
  const parts = [sentence(r)];

  while (parts.join('\n\n').length < size) {
    if (r.chance(0.3))
      parts.push(
        Array.from(
          {length: r.int(2, 5)},
          () =>
            `- **${words(r, 2)}:** ${sentence(r)} See \`${filePath(r)}:${r.int(1, 900)}\`.`,
        ).join('\n'),
      );
    else parts.push(paragraph(r));
  }

  return parts.join('\n\n');
}

/** TypeScript-looking source, numbered as read_file returns it. */
export function sourceLines(r: Rand, lines: number, from = 1): string {
  const out: string[] = [];
  let indent = 0;

  for (let i = 0; i < lines; i++) {
    const kind = r.int(0, 9);
    let line: string;
    if (kind === 0)
      line = `export function ${r.pick(WORDS)}${r.pick(['Of', 'For', 'Into'])}(${r.pick(WORDS)}: string): void {`;
    else if (kind === 1) line = `// ${sentence(r)}`;
    else if (kind === 2)
      line = `const ${r.pick(WORDS)} = await ${r.pick(WORDS)}.${r.pick(WORDS)}(${r.pick(WORDS)});`;
    else if (kind === 3) line = `if (!${r.pick(WORDS)}) return;`;
    else if (kind === 4) line = '}';
    else if (kind === 5) line = '';
    else
      line = `${r.pick(WORDS)}.${r.pick(WORDS)} = ${r.pick(WORDS)}.${r.pick(WORDS)} ?? ${r.int(0, 999)};`;
    if (line === '}') indent = Math.max(0, indent - 1);
    out.push(`${String(from + i).padStart(5)}\t${'  '.repeat(indent)}${line}`);
    if (line.endsWith('{')) indent = Math.min(4, indent + 1);
  }

  return out.join('\n');
}

// --- Commands -------------------------------------------------------------------------------------------------------

export interface Command {
  command: string;
  output: string;
  exitCode: number;
  description?: string;
}

/** A fake pnpm/vitest/tsc/git run of about `size` characters, as run_command would return it. */
export function ordinaryCommand(r: Rand, size: number): Command {
  const kind = r.weighted({
    grep: 4,
    git: 3,
    test: 3,
    typecheck: 2,
    ls: 2,
    cat: 2,
    sql: 1,
    curl: 1,
  });

  const exitCode = r.chance(0.12) ? r.pick([1, 1, 2, 124, 130]) : 0;
  let command: string;
  let line: () => string;

  switch (kind) {
    case 'grep':
      command = `rg -n "${r.pick(WORDS)}\\(|${r.pick(WORDS)}" ${r.pick(DIRS)} | head -${r.int(20, 200)}`;
      line = () =>
        `${filePath(r)}:${r.int(1, 900)}:  ${words(r, r.int(4, 14))}`;

      break;
    case 'git':
      command = r.pick([
        'git status --short',
        'git log --oneline -30',
        'git diff --stat',
        `git diff ${filePath(r)}`,
      ]);

      line = () =>
        r.chance(0.5)
          ? `${r.id(8, '0123456789abcdef')} ${sentence(r)}`
          : `${r.pick(['+', '-', ' '])}  ${words(r, r.int(3, 12))}`;

      break;
    case 'test':
      command = `cd ${r.pick(['packages/core', 'packages/host', 'apps/desktop'])} && node --import tsx --test test/${r.pick(NAMES)}.test.ts`;
      line = () =>
        r.chance(0.9)
          ? `✔ ${words(r, r.int(4, 10))} (${(r.next() * 40).toFixed(4)}ms)`
          : `✖ ${words(r, 6)}\n  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n\n  ${r.int(0, 9)} !== ${r.int(0, 9)}\n\n      at TestContext.<anonymous> (${filePath(r)}:${r.int(1, 400)}:${r.int(1, 40)})`;

      break;
    case 'typecheck':
      command = 'cd apps/desktop && npm run -s typecheck';
      line = () =>
        `${filePath(r)}(${r.int(1, 900)},${r.int(1, 80)}): error TS2345: Argument of type '${r.pick(WORDS)}' is not assignable to parameter of type '${r.pick(WORDS)}'.`;

      break;
    case 'ls':
      command = `ls -la ${r.pick(DIRS)}`;
      line = () =>
        `-rw-r--r--  1 dev  staff  ${String(r.int(100, 90000)).padStart(6)} Nov ${r.int(1, 23)} ${r.int(10, 23)}:${r.int(10, 59)} ${r.pick(NAMES)}.ts`;

      break;
    case 'cat':
      command = `sed -n ${r.int(1, 200)},${r.int(201, 600)}p ${filePath(r)}`;
      line = () => sourceLines(r, 1, r.int(1, 900)).replace(/^\s*\d+\t/, '');
      break;
    case 'sql':
      command = `psql "$DATABASE_URL" -c "select id, kind, length(body) from events where thread_id = '${r.uuid()}' order by seq desc limit 50"`;
      line = () =>
        ` ${r.uuid()} | ${r.pick(WORDS).padEnd(12)} | ${String(r.int(10, 90000)).padStart(6)}`;

      break;
    default:
      command = `curl -s http://127.0.0.1:${r.int(3000, 9999)}/api/${r.pick(WORDS)} | jq .`;
      line = () =>
        `  "${r.pick(WORDS)}": ${r.chance(0.5) ? r.int(0, 9999) : `"${words(r, r.int(1, 5))}"`},`;
  }

  return {command, output: fill(size, line), exitCode};
}

function fill(size: number, line: () => string): string {
  const out: string[] = [];
  let length = 0;

  while (length < size) {
    const l = line();
    out.push(l);
    length += l.length + 1;
  }

  return out.join('\n');
}

/** run_command's result text: the output and its exit code, as the tool formats it. */
export function commandResult(c: Command): string {
  return `${c.output}\n\n[exit code ${c.exitCode}]`;
}

// --- Commands and output that have hung or slowed the app -----------------------------------------------------------

/**
 * Commands and outputs that have frozen n8n Loop, or are shaped to: each is a case a fix must keep handling. Add one
 * here whenever a bug turns out to depend on what a command or its output looked like.
 */
export const TRAPS = {
  /**
   * An inline Python script over ssh, quoted twice, with escaped quotes and `\n`/`\t` all through it. Memory cut it at
   * 600 characters, leaving a quote open, and its quote-stripping regex backtracked exponentially on the backslashes
   * (fixed in cad11237). It hung the host for good on start and on every restart.
   */
  sshPython: (r: Rand): Command => {
    const host = r.pick([
      'research-operator-sa',
      'analytics-bastion',
      'gpu-box-3',
    ]);

    const body: string[] = ['import json, sys, collections'];
    for (let i = 0; i < r.int(18, 30); i++)
      body.push(
        r.pick([
          `rows = [json.loads(l) for l in open(\\"/data/${r.pick(WORDS)}-${i}.jsonl\\")]`,
          `print(\\"%s\\\\t%s\\\\t%d\\" % (r[\\"${r.pick(WORDS)}\\"], r.get(\\"${r.pick(WORDS)}\\", \\"-\\"), len(r)))`,
          `counts = collections.Counter(r[\\"${r.pick(WORDS)}\\"] for r in rows if r.get(\\"ok\\"))`,
          `sys.stdout.write(\\"\\\\n\\".join(\\"%s=%s\\" % kv for kv in counts.most_common(${r.int(5, 50)})))`,
        ]),
      );
    const command = `ssh ${host} 'python3 -c "${body.join('\\n')}"'`;
    const output = fill(
      r.int(2000, 12000),
      () => `${r.pick(WORDS)}\t${r.pick(WORDS)}\t${r.int(0, 99999)}`,
    );

    return {
      command,
      output,
      exitCode: 0,
      description: `Query ${r.pick(WORDS)} counts on ${host}`,
    };
  },
  /** Output that ends in a long run of spaces: `/\s+$/` on it took over a second per rendered frame. */
  trailingSpaces: (): Command => ({
    command: `python3 -c "print('progress' + ' ' * ${50_000})"`,
    output: `progress${' '.repeat(50_000)}`,
    exitCode: 0,
  }),
  /** Blank lines between output and the next text: the status regex's `\n*` backtracked on them. */
  newlineRun: (r: Rand): Command => ({
    command: `node scripts/${r.pick(NAMES)}.mjs --verbose`,
    output: `${fill(2000, () => words(r, 8))}${'\n'.repeat(40_000)}done in ${r.int(1, 90)}s`,
    exitCode: 0,
  }),
  /** One line of minified JSON well past the 40k spill limit. */
  hugeLine: (r: Rand): Command => ({
    command: `curl -s https://api.example.test/v1/${r.pick(WORDS)}?limit=5000`,
    output: JSON.stringify(
      Array.from({length: 2500}, () => ({
        id: r.uuid(),
        name: words(r, 3),
        n: r.int(0, 1e6),
      })),
    ),
    exitCode: 0,
  }),
  /** A build log with colour codes and `\r` progress redraws, as a pipe from a tty-pretending tool gives. */
  ansiProgress: (r: Rand): Command => ({
    command: 'pnpm -r build',
    output:
      Array.from(
        {length: 400},
        (_, i) =>
          `\r\x1b[2K\x1b[36m[build]\x1b[0m ${'█'.repeat(i % 40)}${'░'.repeat(40 - (i % 40))} ${i}/400`,
      ).join('') +
      '\n' +
      fill(
        4000,
        () =>
          `\x1b[32m✓\x1b[0m ${filePath(r)} \x1b[2m${r.int(1, 900)} kB\x1b[22m`,
      ),
    exitCode: 0,
  }),
  /** Wide characters, emoji, right-to-left text and a lone surrogate, as a cut stream can leave. */
  unicode: (r: Rand): Command => ({
    command: `cat fixtures/${r.pick(WORDS)}-i18n.txt`,
    output:
      fill(6000, () =>
        r.pick([
          '日本語のテキスト 🧵🔥',
          'مرحبا بالعالم',
          'Ünïcödé façade — naïve',
          '👩‍👩‍👧‍👦 family',
          'tab\there',
        ]),
      ) + '\ud83d',
    exitCode: 0,
  }),
  /** A heredoc that never closes, for the heredoc-stripping regex. */
  openHeredoc: (r: Rand): Command => ({
    command: `cat > /tmp/${r.pick(WORDS)}.py <<'EOF'\n${Array.from({length: 120}, () => `print("${words(r, 5)}\\t\\n")`).join('\n')}`,
    output: '',
    exitCode: 0,
  }),
} satisfies Record<string, (r: Rand) => Command>;

export type TrapName = keyof typeof TRAPS;
