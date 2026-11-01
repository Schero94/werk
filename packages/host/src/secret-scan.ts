/** Patterns for credentials with a recognisable shape. Kept specific, so ordinary notes about code don't trip them. */
const PATTERNS: [kind: string, pattern: RegExp][] = [
  ['private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['Anthropic key', /\bsk-ant-[\w-]{20,}/],
  ['OpenAI key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})/],
  ['AWS key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['Google key', /\bAIza[\w-]{35}\b/],
  ['Slack token', /\bxox[abprs]-[\w-]{10,}/],
  ['Stripe key', /\b[rs]k_(?:live|test)_[A-Za-z0-9]{20,}/],
  ['JWT', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/],
  ['credentials in a URL', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{3,}@/i],
  [
    'assigned secret',
    /\b(?:api[_-]?key|secret|token|password|passwd)\b\s*[:=]\s*["']?[^\s"']{12,}/i,
  ],
];

/**
 * The kinds of secret `text` seems to contain, or an empty list. `known` are values the host already keeps secret
 * (saved API keys and tokens), found wherever they appear.
 */
export function findSecrets(
  text: string,
  known: Iterable<string> = [],
): string[] {
  const kinds = PATTERNS.filter(([, p]) => p.test(text)).map(([k]) => k);

  for (const value of known)
    if (value.length >= 8 && text.includes(value)) {
      kinds.push('a saved credential');
      break;
    }

  return kinds;
}
