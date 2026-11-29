/**
 * The names the conversation's messages are made of, in one place: message roles, the parts of a message's content,
 * and the kinds of tool output. They're the AI SDK's; naming them here keeps typos out and makes their uses findable.
 */

/** Who a message is from. */
export const ROLE = {
  system: 'system',
  user: 'user',
  assistant: 'assistant',
  tool: 'tool',
} as const;

/** The kinds of part a message's content is made of. */
export const PART = {
  text: 'text',
  reasoning: 'reasoning',
  image: 'image',
  file: 'file',
  toolCall: 'tool-call',
  toolResult: 'tool-result',
} as const;

/** The kinds of output a tool result carries. */
export const OUTPUT = {
  text: 'text',
  json: 'json',
  errorText: 'error-text',
  errorJson: 'error-json',
  executionDenied: 'execution-denied',
  /** Text and images, e.g. a screenshot; see `toolImageOutput`. */
  content: 'content',
} as const;

/** What a model takes beyond text when nothing says otherwise; see `ModelInputs`. */
export const DEFAULT_MODEL_INPUTS = {image: true, pdf: false} as const;

/** What observational memory reports doing; see `MemoryEvent`. */
export const MEMORY_EVENT = {
  observed: 'memory.observed',
  resumed: 'memory.resumed',
  failed: 'memory.failed',
} as const;
