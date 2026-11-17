// Argument parsing: positionals plus --flags. A flag takes the next token as its value unless it's a known boolean.

const BOOLEAN = new Set([
  'fresh',
  'keep-data',
  'interactive',
  'double',
  'right',
  'gone',
  'append',
  'help',
  'json',
  'all',
]);

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];

    if (a === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (a.startsWith('--')) {
      const eq = a.indexOf('=');

      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
        continue;
      }

      const name = a.slice(2);

      if (BOOLEAN.has(name) || i + 1 >= argv.length) flags[name] = true;
      else flags[name] = argv[++i];
      continue;
    }

    positionals.push(a);
  }

  const [command, ...rest] = positionals;

  return {command, positionals: rest, flags};
}

/** A number flag, or `fallback` when absent; throws on garbage so typos don't silently become defaults. */
export function numberFlag(flags, name, fallback) {
  if (flags[name] === undefined) return fallback;
  const n = Number(flags[name]);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number`);

  return n;
}

/** Matches a name against an exact string or a /regex/flags pattern. */
export function nameMatcher(pattern) {
  const re = /^\/(.*)\/([a-z]*)$/s.exec(pattern);

  if (re) {
    const regex = new RegExp(re[1], re[2]);

    return name => regex.test(name);
  }

  return name => name === pattern;
}
