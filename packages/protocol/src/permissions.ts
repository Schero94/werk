import {z} from 'zod';

/**
 * What a permission rule matches, one shape per kind of action the agent asks about:
 * - `exec`: a shell command. `pnpm test` matches that command only; `pnpm test *` also matches it with anything after.
 * - `write`: a file path in the workspace, as a glob: `*` within a folder, `**` across folders, e.g. `docs/**`.
 * - `mcp`: a server's tool, or all of its tools with `*`.
 * - `app`: a kind of change to Rokura's own setup.
 */
export const RuleMatch = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('exec'),
    command: z.string().trim().min(1).max(500),
  }),
  z.object({kind: z.literal('write'), path: z.string().trim().min(1).max(500)}),
  z.object({
    kind: z.literal('mcp'),
    server: z.string().min(1).max(100),
    tool: z.string().min(1).max(200),
  }),
  z.object({kind: z.literal('app'), domain: z.string().min(1).max(100)}),
]);
export type RuleMatch = z.infer<typeof RuleMatch>;

/**
 * A saved answer to an approval, so the agent doesn't ask again. `deny` rules win over `allow` rules, and both are
 * checked after the approval policy: `allow` only skips a question the policy would ask (it never lifts "read-only"),
 * `deny` refuses even what the policy would allow.
 */
export const PermissionRule = z.object({
  decision: z.enum(['allow', 'deny']),
  match: RuleMatch,
});
export type PermissionRule = z.infer<typeof PermissionRule>;

export const MAX_REMEMBERED_RULES = 5;

/** A rule as one line, e.g. "Run `pnpm test *`". */
export function describeRule(rule: PermissionRule): string {
  const m = rule.match;

  switch (m.kind) {
    case 'exec':
      return `Run \`${m.command}\``;
    case 'write':
      return `Write \`${m.path}\``;
    case 'mcp':
      return m.tool === '*' ? `Any ${m.server} tool` : `${m.server}: ${m.tool}`;
    case 'app':
      return `Change Rokura's ${m.domain} settings`;
  }
}

export const sameRule = (a: PermissionRule, b: PermissionRule): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
