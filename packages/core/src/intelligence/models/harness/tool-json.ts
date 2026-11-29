import type {ModelMessage, ToolModelMessage} from 'ai';

import {OUTPUT, PART, ROLE} from '../../../shared/constants.ts';

/**
 * Wraps plain-text tool results as JSON objects (`{result}` / `{error}`) for OpenRouter's Gemini translator.
 *
 * Gemini's native API requires `functionResponse.response` to be a JSON object. When OpenRouter translates an
 * OpenAI-style `role: "tool"` message whose `content` is plain text, it runs a loose `{key: value}` extractor on the
 * string: if the text contains a CSS block or object literal like `html { height: 100% }` or `{ code: 404 }`,
 * OpenRouter extracts that snippet as the whole response and silently drops all surrounding text. Sending valid JSON
 * objects bypasses that extractor so the model receives the complete tool output.
 */
export function wrapToolTextAsJson(messages: ModelMessage[]): ModelMessage[] {
  if (!messages.some(hasPlainTextToolResult)) return messages;

  return messages.map(m => {
    if (!hasPlainTextToolResult(m)) return m;

    const content = m.content.map(p => {
      if (p.type !== PART.toolResult) return p;

      if (p.output.type === OUTPUT.text) {
        return {
          ...p,
          output: {type: OUTPUT.json, value: {result: p.output.value}},
        };
      }

      if (p.output.type === OUTPUT.errorText) {
        return {
          ...p,
          output: {type: OUTPUT.errorJson, value: {error: p.output.value}},
        };
      }

      return p;
    });

    return {...m, content} as ToolModelMessage;
  });
}

function hasPlainTextToolResult(m: ModelMessage): m is ToolModelMessage {
  return (
    m.role === ROLE.tool &&
    m.content.some(
      p =>
        p.type === PART.toolResult &&
        (p.output.type === OUTPUT.text || p.output.type === OUTPUT.errorText),
    )
  );
}
