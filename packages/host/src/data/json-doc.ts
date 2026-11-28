import type {ReadJsonOptions} from '../stores/json-file';
import type {DocumentStore} from './storage';

/**
 * A JSON document read with a fallback and replaced whole: JsonFile's counterpart over a DocumentStore, so a store
 * keeps working on files or a database alike.
 */
export class JsonDoc<T> {
  constructor(
    private readonly docs: DocumentStore,
    readonly name: string,
    private readonly fallback: T | (() => T),
    private readonly options: ReadJsonOptions<T> = {},
  ) {}

  /** The document, or the fallback when there's none or it can't be read, parsed or checked. */
  async read(): Promise<T> {
    const text = await this.docs.read(this.name);
    if (text === undefined) return this.fresh();

    try {
      const raw: unknown = JSON.parse(text);

      return this.options.parse ? this.options.parse(raw) : (raw as T);
    } catch (error) {
      this.options.onError?.(error);

      return this.fresh();
    }
  }

  /** `indent` for documents people open by hand. */
  async write(value: T, indent?: number): Promise<void> {
    await this.docs.write(this.name, JSON.stringify(value, null, indent));
  }

  /** Changes whenever the document does; 0 when there's none. */
  async version(): Promise<number> {
    return this.docs.version(this.name);
  }

  private fresh(): T {
    return typeof this.fallback === 'function'
      ? (this.fallback as () => T)()
      : this.fallback;
  }
}
