import type { ApprovalPolicy } from "@rokura/protocol";

export type Decision = "allow" | "ask" | "deny";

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

// Shell metacharacters that could chain or redirect a "safe" command into something else.
const CHAINING = /[;&|><`$()]/;

export function decideExec(policy: ApprovalPolicy, command: string): Decision {
  const cmd = command.trim();
  if (policy === "yolo") return "allow";
  if (policy === "read-only") return isSafe(cmd) ? "allow" : "deny";
  if (DANGEROUS_COMMANDS.some((re) => re.test(cmd))) return "ask";
  if (policy === "auto") return "allow";
  return isSafe(cmd) ? "allow" : "ask";
}

export function decideWrite(policy: ApprovalPolicy): Decision {
  if (policy === "read-only") return "deny";
  return policy === "auto" || policy === "yolo" ? "allow" : "ask";
}

/** MCP tools can't be inspected, so only the server's own read-only hint lets them skip a question. */
export function decideMcp(policy: ApprovalPolicy, readOnly: boolean): Decision {
  if (readOnly) return "allow";
  if (policy === "read-only") return "deny";
  return policy === "auto" || policy === "yolo" ? "allow" : "ask";
}

/**
 * Changes to Rokura itself are always asked about, even under "auto" and "yolo" (the card is also where the user
 * enters keys and signs in): a server started with a command runs outside
 * the sandbox. They don't touch the workspace, so "read-only" asks too rather than refusing.
 */
export function decideApp(): Decision {
  return "ask";
}

function isSafe(cmd: string): boolean {
  return !CHAINING.test(cmd) && SAFE_COMMANDS.some((re) => re.test(cmd));
}
