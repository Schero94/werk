import type {LanguageModel} from 'ai';

/**
 * How Rokura connects to one family of provider APIs. What to send them (options, caching, tool names) is the
 * model harness's job; see `harness/`.
 */
export interface Adapter {
  create(
    modelId: string,
    opts: {apiKey: string; baseURL?: string; providerName: string},
  ): Exclude<LanguageModel, string>;
}
