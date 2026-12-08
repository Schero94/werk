import type {LanguageModel} from 'ai';

/**
 * How Rokura connects to one family of provider APIs. What to send them (options, caching, tool names) is the
 * model harness's job; see `harness/`.
 */
export interface AdapterOptions {
  apiKey?: string;
  baseURL?: string;
  /** Extra HTTP headers sent on every request (e.g. gateway virtual key headers). */
  headers?: Record<string, string>;
  /** Google Cloud project and region for Vertex AI Application Default Credentials. */
  project?: string;
  location?: string;
  providerName: string;
}

export interface Adapter {
  create(modelId: string, opts: AdapterOptions): Exclude<LanguageModel, string>;
}
