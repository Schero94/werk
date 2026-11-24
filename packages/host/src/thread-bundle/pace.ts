import {setImmediate as nextTurn} from 'node:timers/promises';

/**
 * How long a step of an export may hold the main process before it lets other work run. Exporting runs in the main
 * process, where a long thread's megabytes of JSON would otherwise freeze the whole app (IPC, streaming turns) for a
 * second or more; this keeps each stretch short enough to go unnoticed.
 */
const SLICE_MS = 10;

/** Clock reads are cheap but not free, so `step` only checks the time every this many calls. */
const CHECK_EVERY = 64;

/** Splits long synchronous work into short slices: call `step()` often, and await it only when it returns a promise. */
export class Pace {
  private start = performance.now();
  private steps = 0;

  /** A promise to await when the current slice has run long enough, else undefined, so the caller needn't await. */
  step(): Promise<void> | undefined {
    if (++this.steps % CHECK_EVERY !== 0) return undefined;

    return this.due();
  }

  /** Like `step`, but checks the clock every time: for steps that each take a while, e.g. a whole file. */
  due(): Promise<void> | undefined {
    if (performance.now() - this.start < SLICE_MS) return undefined;

    return nextTurn().then(() => {
      this.start = performance.now();
    });
  }
}

/** How much text is gathered before it's encoded, so a big file isn't encoded in one go, nor in tiny pieces. */
const BATCH = 256 * 1024;

/** A value written natively that's longer than this took a while, so the clock is checked after it. */
const LONG = 64 * 1024;

/**
 * `JSON.stringify(value, null, 1)` as UTF-8 bytes, the same byte for byte, written a part at a time so a big value
 * doesn't hold the main process. Arrays and objects are walked here down to `depth`; what's below is written natively.
 */
export async function prettyJsonBytes(
  value: unknown,
  pace: Pace,
  depth = 4,
): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let batch = '';

  const write = (text: string) => {
    batch += text;
    if (batch.length < BATCH) return;
    chunks.push(Buffer.from(batch));
    batch = '';
  };

  /** What JSON writes for `v` when it isn't walked here; undefined when JSON leaves it out (undefined, functions). */
  const native = (v: unknown, indent: string): string | undefined => {
    const text = JSON.stringify(v, null, 1) as string | undefined;
    // JSON escapes newlines inside strings, so every one here starts a line that needs the outer indentation.

    return text && indent && text.includes('\n')
      ? text.replaceAll('\n', `\n${indent}`)
      : text;
  };

  const walked = (v: unknown, level: number): v is object =>
    level < depth &&
    v !== null &&
    typeof v === 'object' &&
    typeof (v as {toJSON?: unknown}).toJSON !== 'function';

  /** Writes `v`, which starts on a line indented by `indent`, after `head`; false when JSON leaves it out. */
  const put = async (
    head: string,
    v: unknown,
    indent: string,
    level: number,
  ): Promise<boolean> => {
    if (!walked(v, level)) {
      const text = native(v, indent);
      if (text === undefined) return false;
      write(head + text);
      await (text.length > LONG ? pace.due() : pace.step());

      return true;
    }

    const inner = `${indent} `;

    if (Array.isArray(v)) {
      if (!v.length) {
        write(`${head}[]`);

        return true;
      }

      write(`${head}[`);

      for (let i = 0; i < v.length; i++) {
        const sep = `${i ? ',' : ''}\n${inner}`;
        // JSON writes what it would leave out of an object as null in an array.
        if (!(await put(sep, v[i], inner, level + 1))) write(`${sep}null`);
      }

      write(`\n${indent}]`);

      return true;
    }

    let first = true;

    for (const [key, item] of Object.entries(v)) {
      const sep = `${first ? `${head}{` : ','}\n${inner}${JSON.stringify(key)}: `;
      if (await put(sep, item, inner, level + 1)) first = false;
    }

    write(first ? `${head}{}` : `\n${indent}}`);

    return true;
  };

  await put('', value, '', 0);
  if (batch) chunks.push(Buffer.from(batch));

  return concat(chunks);
}

/** The chunks as one array of their own, not a view into Node's shared pool as a small Buffer can be. */
export function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;

  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }

  return out;
}
