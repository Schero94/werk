import type {ApprovalPolicy} from '@n8n-loop/protocol';

export type Decision = 'allow' | 'ask' | 'deny';

// Read-only commands that are safe to run without asking under the "ask" policy.
const SAFE_COMMANDS = [
  /^(ls|pwd|cat|head|tail|wc|file|stat|which|echo|tree|du|df)(\s|$)/,
  /^(rg|grep|find|fd)(\s|$)/,
  /^git (status|diff|log|show|branch|rev-parse|ls-files|blame)(\s|$)/,
];

// Always asked about under the "auto" policy; only "yolo" runs them without asking.
const DANGEROUS_COMMANDS = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/i,
  /\bsudo\b/,
  /\bgit\s+push\b/,
  /\bgit\s+reset\s+--hard\b/,
  /\bgit\s+clean\b.*-[a-z]*f/,
  /\b(curl|wget)\b.*\|\s*(ba|z)?sh\b/,
  /\bchmod\s+-R\b/,
  /\bmkfs\b|\bdd\s+if=/,
];

// Shell features that could turn a "safe" command into something else: redirects, substitution, subshells, background.
const UNSAFE_SHELL = /[><`$()]|(?<!&)&(?!&)/;
// Redirects that only discard or merge output, e.g. `2>/dev/null` or `2>&1`: they write nothing, so they're dropped
// before the check above.
const HARMLESS_REDIRECTS =
  /\s*(?:(?:[12]|&)?>>?\s*\/dev\/null(?![\w./-])|[12]>&[12](?!\d))/g;

// Ways to chain commands; a chain is safe when every command in it is.
const CHAIN_SPLIT = /\s*(?:&&|\|\||;|\|)\s*/;
// Options that make an otherwise read-only command write or run something.
const UNSAFE_OPTIONS =
  /\s-(exec|execdir|ok|okdir|delete|fprint\w*)\b|\s--output\b/;

export function decideExec(policy: ApprovalPolicy, command: string): Decision {
  const cmd = command.trim();
  if (policy === 'yolo') return 'allow';
  if (policy === 'read-only') return isSafe(cmd) ? 'allow' : 'deny';
  if (DANGEROUS_COMMANDS.some(re => re.test(cmd))) return 'ask';
  if (policy === 'auto') return 'allow';

  return isSafe(cmd) ? 'allow' : 'ask';
}

export function decideWrite(policy: ApprovalPolicy): Decision {
  if (policy === 'read-only') return 'deny';

  return policy === 'auto' || policy === 'yolo' ? 'allow' : 'ask';
}

/**
 * Reaching a folder outside the workspace is asked about under every policy but "yolo"; "read-only" asks too, since
 * reading there is fine and writes are still refused by the write check that follows. A read-only subagent asks only
 * when its parent would, so it never asks under a "yolo" parent.
 */
export function decideExternal(
  policy: ApprovalPolicy,
  parent?: ApprovalPolicy,
): Decision {
  if (policy === 'read-only' && parent) return decideExternal(parent);

  return policy === 'yolo' ? 'allow' : 'ask';
}

/**
 * Running a command outside the sandbox, with the user's full permissions, is asked about under every policy but
 * "yolo", whatever the command; "read-only" refuses it.
 */
export function decideOutsideSandbox(policy: ApprovalPolicy): Decision {
  if (policy === 'yolo') return 'allow';

  return policy === 'read-only' ? 'deny' : 'ask';
}

/**
 * MCP tools can't be inspected, so only the server's own read-only hint lets them skip a question. That hint is the
 * server's claim, not something Rokura checked, so under the "read-only" policy it isn't enough on its own: those calls
 * are asked about, and the rest refused. A read-only subagent asks only when its parent would, which for read-only
 * tools is only under a read-only parent.
 */
export function decideMcp(
  policy: ApprovalPolicy,
  readOnly: boolean,
  parent?: ApprovalPolicy,
): Decision {
  if (policy === 'read-only') {
    if (!readOnly) return 'deny';

    return parent ? decideMcp(parent, readOnly) : 'ask';
  }

  if (readOnly) return 'allow';

  return policy === 'auto' || policy === 'yolo' ? 'allow' : 'ask';
}

/**
 * Changes to Rokura itself are always asked about, even under "auto" and "yolo" (the card is also where the user
 * enters keys and signs in): a server started with a command runs outside
 * the sandbox. They don't touch the workspace, so "read-only" asks too rather than refusing.
 */
export function decideApp(): Decision {
  return 'ask';
}

/** Each command in a chain like `cd src && ls | head` is on the safe list, with no redirects or substitution. */
function isSafe(cmd: string): boolean {
  return commandParts(cmd)?.every(isSafeOne) ?? false;
}

/**
 * The commands in a chain like `cd src && pnpm test | tail`, or null when it uses shell features (redirects,
 * substitution, subshells, background jobs) that could hide another command.
 */
export function commandParts(cmd: string): string[] | null {
  const bare = cmd.replace(HARMLESS_REDIRECTS, '');
  if (UNSAFE_SHELL.test(bare)) return null;

  return chainParts(bare);
}

/** Why the "read-only" policy refuses `cmd`, told to the model so it can change the command rather than give up. */
export function execRefusal(command: string): string {
  const cmd = command.trim();
  const parts = commandParts(cmd);

  if (!parts) {
    return 'The "read-only" policy runs no command with redirects, substitution, subshells or background jobs (> < ` $ ( ) &). Run it without them; discarding output with 2>/dev/null or >/dev/null is allowed.';
  }

  const refused = parts.filter(part => !isSafeOne(part));

  return `The "read-only" policy runs only commands that read: cd, ls, cat, head, tail, wc, rg, grep, find, git status/diff/log/show and the like. Not allowed here: ${refused.map(p => `\`${p}\``).join(', ')}. Use read_file, list_files and search for anything else.`;
}

/** The commands in a chain, split on `&&`, `||`, `;` and `|` whatever else the text holds. */
export function chainParts(cmd: string): string[] {
  return cmd.split(CHAIN_SPLIT).map(part => part.trim().replace(/\s+/g, ' '));
}

export const isDangerous = (cmd: string): boolean =>
  DANGEROUS_COMMANDS.some(re => re.test(cmd));

export function isSafeOne(cmd: string): boolean {
  if (/^cd(\s|$)/.test(cmd)) return true;

  return (
    !UNSAFE_OPTIONS.test(` ${cmd}`) && SAFE_COMMANDS.some(re => re.test(cmd))
  );
}
