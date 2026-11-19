import type {ModelMessage} from 'ai';

import {textLength} from '../../intelligence/context/context-breakdown.ts';
import {modelView} from '../../intelligence/memory/index.ts';
import {estimateTokens} from '../../shared/units.ts';

/** What the budget measures against: the session's conversation, prompt and window, read when asked. */
export interface BudgetSource {
  readonly messages: readonly ModelMessage[];
  systemPrompt(): string | undefined;
  contextWindow(): number | undefined;
}

/**
 * How much of the context window a session's next request takes: the last call's measured size plus an estimate of what
 * was added since, or the whole request estimated when nothing's measured yet.
 */
export class ContextBudget {
  /** The last model call's context size, in tokens. */
  contextTokens = 0;
  /** How many messages `contextTokens` covers; what came after is estimated. */
  measuredAt = 0;
  /** Characters of the tool definitions the model is sent. */
  toolChars = 0;

  constructor(private readonly source: BudgetSource) {}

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

    return this.contextTokens > 0
      ? this.contextTokens +
          estimateTokens(textLength(messages.slice(this.measuredAt)))
      : estimateTokens(
          (this.source.systemPrompt()?.length ?? 0) +
            this.toolChars +
            textLength(modelView(messages)),
        );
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

  /** The request is smaller now; until the next call measures it, it's estimated whole. */
  unmeasure(): void {
    this.contextTokens = 0;
  }

  contextFullMessage(over: number): string {
    const window = this.source.contextWindow() ?? 0;

    return `The conversation no longer fits this thread's context window: the next request needs about ${window + over} tokens, and the window is ${window}.`;
  }
}
