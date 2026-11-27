import type {ModelMessage} from 'ai';

import {
  countAttachmentRefs,
  IMAGE_CHARS,
  imagesToDrop,
} from '../../intelligence/attachments.ts';
import {textLength} from '../../intelligence/context/context-breakdown.ts';
import {modelView} from '../../intelligence/memory/index.ts';
import {estimateTokens} from '../../shared/units.ts';

/** What the budget measures against: the session's conversation, prompt and window, read when asked. */
export interface BudgetSource {
  readonly messages: readonly ModelMessage[];
  systemPrompt(): string | undefined;
  contextWindow(): number | undefined;
  /** The most images one request sends; the rest aren't counted. All of them when absent. */
  maxImages?(): number;
}

/**
 * How much of the context window a session's next request takes: the last call's measured size plus an estimate of what
 * was added since, or the whole request estimated when nothing's measured yet.
 */
export class ContextBudget {
  /** The last model call's context size, in tokens. */
  private _contextTokens = 0;
  /** How many messages `_contextTokens` covers; what came after is estimated. */
  private measuredAt = 0;
  /** Characters of the tool definitions the model is sent. */
  toolChars = 0;

  constructor(private readonly source: BudgetSource) {}

  /** The last model call's context size, in tokens; 0 when unmeasured. */
  get contextTokens(): number {
    return this._contextTokens;
  }

  /**
   * By how many tokens the next request would go over the context window, estimated: the last call's measured size
   * plus what was added since, or when nothing's measured (a new session, or after a resume) the whole request.
   * Zero or less when it fits or there's no window.
   */
  overLimit(): number {
    const window = this.source.contextWindow();
    if (!window) return 0;

    return this.nextRequestTokens() - window;
  }

  /** The next request's size in tokens, estimated as `overLimit` describes. */
  nextRequestTokens(): number {
    const {messages} = this.source;
    if (this._contextTokens > 0)
      return (
        this._contextTokens +
        estimateTokens(textLength(messages.slice(this.measuredAt)))
      );
    const view = modelView(messages);

    return estimateTokens(
      (this.source.systemPrompt()?.length ?? 0) +
        this.toolChars +
        textLength(view) -
        this.leftOutImages(view) * IMAGE_CHARS,
    );
  }

  /** Images the request leaves out to stay within the limit, which `textLength` counted. */
  private leftOutImages(view: readonly ModelMessage[]): number {
    const max = this.source.maxImages?.();

    return max === undefined ? 0 : imagesToDrop(countAttachmentRefs(view), max);
  }

  /** The next request's share of the context window; 0 without a window. */
  windowShare(): number {
    const window = this.source.contextWindow();

    return window ? this.nextRequestTokens() / window : 0;
  }

  /** The conversation before `upTo` as it's sent now, in tokens, roughly. */
  sentTokens(upTo: number): number {
    return estimateTokens(
      (this.source.systemPrompt()?.length ?? 0) +
        this.toolChars +
        textLength(modelView(this.source.messages.slice(0, upTo))),
    );
  }

  /** Records a measured context size covering the first `at` messages. */
  measure(tokens: number, at: number): void {
    if (tokens <= 0) {
      this.unmeasure();

      return;
    }

    this._contextTokens = tokens;
    this.measuredAt = at;
  }

  /** The request is smaller now; until the next call measures it, it's estimated whole. */
  unmeasure(): void {
    this._contextTokens = 0;
    this.measuredAt = 0;
  }

  contextFullMessage(over: number): string {
    const window = this.source.contextWindow() ?? 0;

    return `The conversation no longer fits this thread's context window: the next request needs about ${window + over} tokens, and the window is ${window}.`;
  }
}
