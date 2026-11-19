import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';

import {writeFileAtomic} from './durable-file';

export interface ReadJsonOptions<T> {
  /** Checks and shapes what was parsed, e.g. a zod schema's parse; throwing counts as unreadable. */
  parse?: (raw: unknown) => T;
  /** Called when the file is there but can't be read, parsed or checked; not when it's missing. */
  onError?: (error: unknown) => void;
}

const isMissing = (error: unknown) =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

const fallbackOf = <T>(fallback: T | (() => T)): T =>
  typeof fallback === 'function' ? (fallback as () => T)() : fallback;

function decode<T>(
  text: () => string,
  fallback: T | (() => T),
  {parse, onError}: ReadJsonOptions<T>,
): T {
  try {
    const raw: unknown = JSON.parse(text());

    return parse ? parse(raw) : (raw as T);
  } catch (error) {
    if (!isMissing(error)) onError?.(error);

    return fallbackOf(fallback);
  }
}

/**
 * A JSON file's contents, or `fallback` when it's missing or can't be read. Pass a function as `fallback` for a fresh
 * value each time. Without `parse` the contents aren't checked: the cast is the caller's.
 */
export function readJsonFile<T>(
  path: string,
  fallback: T | (() => T),
  options: ReadJsonOptions<T> = {},
): T {
  return decode(() => readFileSync(path, 'utf8'), fallback, options);
}

/** readJsonFile without blocking. */
export async function readJsonFileAsync<T>(
  path: string,
  fallback: T | (() => T),
  options: ReadJsonOptions<T> = {},
): Promise<T> {
  let text: string;

  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (!isMissing(error)) options.onError?.(error);

    return fallbackOf(fallback);
  }

  return decode(() => text, fallback, options);
}

/** A JSON file read with a fallback and written atomically. */
export class JsonFile<T> {
  constructor(
    readonly path: string,
    private readonly fallback: T | (() => T),
    private readonly options: ReadJsonOptions<T> = {},
  ) {}

  read(): T {
    return readJsonFile(this.path, this.fallback, this.options);
  }

  readAsync(): Promise<T> {
    return readJsonFileAsync(this.path, this.fallback, this.options);
  }

  /** `indent` for files people open by hand. */
  write(value: T, indent?: number): void {
    writeFileAtomic(this.path, JSON.stringify(value, null, indent));
  }
}
