import {
  InvalidToolInputError,
  NoSuchToolError,
  type ToolCallRepairFunction,
  type ToolSet,
} from 'ai';

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isHexDigit = (ch: string | undefined): boolean =>
  ch !== undefined && /^[0-9a-fA-F]$/.test(ch);

const VALID_ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't']);

/** Strips optional surrounding markdown code fences (e.g. ```json ... ```). */
function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);

  return match ? match[1]!.trim() : trimmed;
}

/** Finds the index of the next non-whitespace character at or after `from`, or -1. */
function nextNonWsIndex(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const ch = text[i]!;
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') return i;
  }

  return -1;
}

/**
 * Deterministic single-pass JSON syntax repair for common model mistakes:
 * trailing commas, raw control characters in strings, invalid backslash escapes,
 * and unescaped double quotes inside string values.
 */
function repairJsonSyntax(text: string): string {
  const stack: Array<{kind: '{' | '['; expectKey: boolean}> = [];
  let inString = false;
  let stringIsKey = false;
  let out = '';

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;

    if (!inString) {
      if (ch === '"') {
        const top = stack.at(-1);
        inString = true;
        stringIsKey = top?.kind === '{' && top.expectKey;
        out += ch;
        continue;
      }

      if (ch === '{') {
        stack.push({kind: '{', expectKey: true});
        out += ch;
        continue;
      }

      if (ch === '[') {
        stack.push({kind: '[', expectKey: false});
        out += ch;
        continue;
      }

      if (ch === '}' || ch === ']') {
        stack.pop();
        out += ch;
        continue;
      }

      if (ch === ':') {
        const top = stack.at(-1);
        if (top?.kind === '{') top.expectKey = false;
        out += ch;
        continue;
      }

      if (ch === ',') {
        const nextIdx = nextNonWsIndex(text, i + 1);
        const nextCh = nextIdx === -1 ? undefined : text[nextIdx];
        // Drop trailing commas before `}` or `]`.
        if (nextCh === '}' || nextCh === ']') continue;
        const top = stack.at(-1);
        if (top?.kind === '{') top.expectKey = true;
        out += ch;
        continue;
      }

      out += ch;
      continue;
    }

    // Inside a JSON string literal.
    if (ch === '\\') {
      const next = text[i + 1];

      if (next !== undefined && VALID_ESCAPES.has(next)) {
        out += ch + next;
        i++;
        continue;
      }

      if (
        next === 'u' &&
        isHexDigit(text[i + 2]) &&
        isHexDigit(text[i + 3]) &&
        isHexDigit(text[i + 4]) &&
        isHexDigit(text[i + 5])
      ) {
        out += text.slice(i, i + 6);
        i += 5;
        continue;
      }

      // Invalid escape (e.g. `\s` or `\'` in a regex) — escape the backslash itself.
      out += '\\\\';
      continue;
    }

    const code = ch.charCodeAt(0);

    if (code < 0x20) {
      if (ch === '\n') out += '\\n';
      else if (ch === '\r') out += '\\r';
      else if (ch === '\t') out += '\\t';
      else if (ch === '\b') out += '\\b';
      else if (ch === '\f') out += '\\f';
      else out += `\\u${code.toString(16).padStart(4, '0')}`;
      continue;
    }

    if (ch === '"') {
      const nextIdx = nextNonWsIndex(text, i + 1);
      const nextCh = nextIdx === -1 ? undefined : text[nextIdx];
      const top = stack.at(-1);

      let canClose = false;

      if (!top) {
        canClose = nextCh === undefined;
      } else if (stringIsKey) {
        canClose = nextCh === ':';
      } else if (top.kind === '{') {
        if (nextCh === '}') {
          canClose = true;
        } else if (nextCh === ',') {
          const afterCommaIdx = nextNonWsIndex(text, nextIdx + 1);
          const afterCommaCh =
            afterCommaIdx === -1 ? undefined : text[afterCommaIdx];

          canClose = afterCommaCh === '"' || afterCommaCh === '}';
        }
      } else {
        canClose = nextCh === ']' || nextCh === ',';
      }

      if (canClose) {
        inString = false;
        stringIsKey = false;
        out += '"';
      } else {
        out += '\\"';
      }

      continue;
    }

    out += ch;
  }

  return out;
}

/**
 * Attempts deterministic, zero-LLM repair of a raw tool-call JSON input string.
 * Returns normalized valid JSON for an object payload, or `undefined` if it cannot be repaired.
 */
export function repairJsonInput(raw: string, depth = 0): string | undefined {
  if (depth > 2) return undefined;
  const cleaned = stripCodeFences(raw);
  if (!cleaned) return undefined;

  // First try parsing as-is: handles code-fenced JSON and double-encoded JSON string payloads.
  try {
    const parsed: unknown = JSON.parse(cleaned);
    if (typeof parsed === 'string') return repairJsonInput(parsed, depth + 1);
    if (isPlainObject(parsed)) return JSON.stringify(parsed);

    return undefined;
  } catch {
    // Fall through to deterministic syntax repair.
  }

  const candidate = repairJsonSyntax(cleaned);

  try {
    const parsed: unknown = JSON.parse(candidate);
    if (typeof parsed === 'string') return repairJsonInput(parsed, depth + 1);
    if (isPlainObject(parsed)) return JSON.stringify(parsed);
  } catch {
    // Unrecoverable malformed JSON.
  }

  return undefined;
}

/**
 * Deterministic `streamText` tool-call repair handler (no extra LLM calls).
 * Respects and returns model-facing tool names as present in `tools`.
 */
export const repairToolCall: ToolCallRepairFunction<ToolSet> = async ({
  toolCall,
  tools,
  error,
}) => {
  if (NoSuchToolError.isInstance(error)) {
    const wanted = toolCall.toolName.trim().toLowerCase();
    const matched = Object.keys(tools).find(
      name => name.toLowerCase() === wanted,
    );

    if (!matched || matched === toolCall.toolName) return null;

    const repairedInput = repairJsonInput(toolCall.input);

    return {
      ...toolCall,
      toolName: matched,
      ...(repairedInput ? {input: repairedInput} : {}),
    };
  }

  if (InvalidToolInputError.isInstance(error)) {
    const repaired = repairJsonInput(toolCall.input);
    if (!repaired || repaired === toolCall.input) return null;

    return {
      ...toolCall,
      input: repaired,
    };
  }

  return null;
};
