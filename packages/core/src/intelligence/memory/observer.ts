import {generateText, type ModelMessage} from 'ai';

import {ROLE} from '../../shared/constants.ts';
import {wellFormed} from '../../shared/text.ts';
import type {DurableCandidate} from './long-term.ts';
import {
  notesShare,
  OBSERVER_SYSTEM,
  observerPrompt,
  parseOutput,
  REFLECTOR_SYSTEM,
  reflectorPrompt,
} from './prompts.ts';
import {formatTranscript} from './transcript.ts';
import {
  type Memory,
  type MemoryModel,
  type MemoryUsage,
  trackedCall,
} from './types.ts';

/** Share of the memory model's window one request may fill, leaving room for the instructions and the reply. */
const REQUEST_SHARE = 0.6;

/** Share of the size the Reflector aims for that the newest observations take, kept as they were written. */
const KEEP_SHARE = 1 / 3;

/**
 * The least and the most of its length the Reflector is asked to keep in one rewrite: a harder squeeze loses detail,
 * and a log still too long is rewritten again at the next observation, its oldest part for the second time.
 */
const REFLECT_SHARES = [0.2, 0.7] as const;

export interface ObserveInput {
  memory: MemoryModel;
  /** The memory so far, if any. */
  previous?: Memory;
  /** The messages since `previous`, to observe. */
  messages: readonly ModelMessage[];
  /** Above this many tokens, the log is reflected: rewritten shorter. Never, when absent. */
  reflectAboveTokens?: number;
  /**
   * The size the Reflector aims for, below `reflectAboveTokens` so the log isn't rewritten at every observation: the
   * newest observations are kept as written and the older ones rewritten to fit. Without it, the whole log is rewritten,
   * as short as the Reflector makes it.
   */
  reflectToTokens?: number;
  /** Most tokens the working set may take; a bigger one is dropped, and the one before it kept. Any size when absent. */
  workingSetTokens?: number;
  /**
   * Most Observer calls; the messages past what they can read are left for the next observation. Unlimited when absent.
   * Only applies when the memory model's window is known and the messages don't fit one call.
   */
  maxBatches?: number;
  /** Most tokens one Observer call is sent, when that's less than the memory model's window allows. */
  batchTokens?: number;
  /** Most time one Observer or Reflector call may take; `OBSERVER_CALL_TIMEOUT_MS` when absent. */
  callTimeoutMs?: number;
  /** Long-term memory as rendered for the prompt, so the Observer doesn't suggest keeping what's already kept. */
  longTerm?: string;
  signal?: AbortSignal;
}

export interface ObserveResult extends Memory {
  /** How many of `messages`, from the first, the observations cover; fewer than all when `maxBatches` cut them short. */
  count: number;
  reflected: boolean;
  usage: MemoryUsage;
  /** Facts the Observer found worth keeping beyond the thread; candidates for long-term memory, not saved with it. */
  durable: DurableCandidate[];
}

/** Most time one Observer or Reflector call may take before it's given up on. */
const OBSERVER_CALL_TIMEOUT_MS = 90_000;

/**
 * Runs the Observer on the new messages and appends what it observed to the log; then, if the log has grown too big,
 * the Reflector, which rewrites it shorter. Messages that don't fit the memory model's window in one call are observed
 * in batches, each on top of the log the one before left. A log that is already too big is rewritten first: every
 * batch is sent with the whole log, so a big one leaves little room for messages and is paid for again in each batch.
 */
export async function observe(input: ObserveInput): Promise<ObserveResult> {
  const {messages, reflectAboveTokens} = input;
  const budget = input.memory.contextWindow
    ? Math.floor(input.memory.contextWindow * REQUEST_SHARE)
    : Number.POSITIVE_INFINITY;

  // Only the Observer's batches are held to it; the Reflector still reads all it can.
  const batchBudget = Math.min(
    budget,
    input.batchTokens ?? Number.POSITIVE_INFINITY,
  );

  const usage: MemoryUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };

  const durable: DurableCandidate[] = [];
  const callTimeout = input.callTimeoutMs ?? OBSERVER_CALL_TIMEOUT_MS;

  const ask = async (
    system: string,
    prompt: string,
  ): Promise<Memory & {durable: DurableCandidate[]}> => {
    const kind = system === REFLECTOR_SYSTEM ? 'reflector' : 'observer';
    const result = await trackedCall(input.memory, kind, () =>
      generateText({
        model: input.memory.model,
        providerOptions: input.memory.providerOptions,
        system,
        // The transcript quotes tool output, which may hold a string cut mid-character; one would fail the request.
        messages: [{role: ROLE.user, content: wellFormed(prompt)}],
        temperature: 0.3,
        // Each call has its own limit, so a stuck one fails fast instead of using up the whole observation's time.
        abortSignal: input.signal
          ? AbortSignal.any([input.signal, AbortSignal.timeout(callTimeout)])
          : AbortSignal.timeout(callTimeout),
      }),
    );

    const {
      inputTokens = 0,
      outputTokens = 0,
      inputTokenDetails,
      outputTokenDetails,
    } = result.totalUsage;

    usage.inputTokens += inputTokens;
    usage.outputTokens += outputTokens;
    usage.cacheReadTokens += inputTokenDetails?.cacheReadTokens ?? 0;
    usage.cacheWriteTokens += inputTokenDetails?.cacheWriteTokens ?? 0;

    // Only the observations join the log; the reply's other sections don't count towards its size.
    const tokens = Math.round(
      textTokens(result.text, outputTokens, outputTokenDetails) *
        notesShare(result.text),
    );

    return {...parseOutput(result.text), tokens};
  };

  let reflected = false;
  // The Reflector couldn't make the log shorter; it isn't asked again for this observation.
  let stuck = false;

  /** The log rewritten shorter when it's over its size, else as it is. */
  const shortened = async (memory: Memory): Promise<Memory> => {
    if (
      stuck ||
      reflectAboveTokens === undefined ||
      memory.tokens <= reflectAboveTokens
    )
      return memory;
    const shorter = await reflect(
      memory,
      budget,
      input.reflectToTokens,
      async prompt => {
        const {durable: _, ...log} = await ask(REFLECTOR_SYSTEM, prompt);

        return log;
      },
    );

    if (!shorter) stuck = true;
    else reflected = true;

    return shorter ?? memory;
  };

  let memory = input.previous && (await shortened(input.previous));
  let count = 0;
  let batches = 0;

  while (
    count < messages.length &&
    batches < (input.maxBatches ?? Number.POSITIVE_INFINITY)
  ) {
    const room = batchBudget - (memory?.tokens ?? 0);
    const end = batchEnd(messages, count, room);
    let observed: Awaited<ReturnType<typeof ask>>;

    try {
      observed = await ask(
        OBSERVER_SYSTEM,
        observerPrompt(memory, messages.slice(count, end), input.longTerm),
      );
    } catch (err) {
      // The batches before it are kept; the next observation picks up from there.
      if (batches > 0) break;
      throw err;
    }

    durable.push(...observed.durable);

    if (!observed.observations)
      throw new Error('The Observer wrote no observations');
    const {durable: _, ...log} = observed;

    if (
      log.workingSet &&
      input.workingSetTokens !== undefined &&
      estimate(log.workingSet.length) > input.workingSetTokens
    )
      delete log.workingSet;
    memory = append(memory, log);
    count = end;
    batches++;
  }

  if (!memory) throw new Error('The Observer had nothing to observe');

  memory = await shortened(memory);

  return {...memory, count, reflected, usage, durable};
}

/**
 * Has the Reflector rewrite the log shorter, towards `target` tokens when given: the newest observations, up to a
 * share of that size, stay as they were written, and the older ones are rewritten to fit the rest. Of a log too big
 * for the memory model to read whole, only the oldest part it can read is rewritten. The working set isn't the
 * Reflector's to rewrite. Undefined when that didn't make the log shorter.
 */
async function reflect(
  memory: Memory,
  budget: number,
  target: number | undefined,
  ask: (prompt: string) => Promise<Memory>,
): Promise<Memory | undefined> {
  const blocks = memory.observations.split(/\n{2,}/);
  const perChar = memory.tokens / Math.max(1, memory.observations.length);
  const size = (block: string) => block.length * perChar;
  let head = blocks.length;

  if (target !== undefined) {
    let kept = 0;

    while (head > 1 && kept + size(blocks[head - 1]!) <= target * KEEP_SHARE)
      kept += size(blocks[--head]!);
  }

  let fits = 0;
  let read = 0;

  while (fits < head && read + size(blocks[fits]!) <= budget)
    read += size(blocks[fits++]!);
  if (fits === 0) return undefined;
  head = fits;

  const old = blocks.slice(0, head).join('\n\n');
  const rest = blocks.slice(head).join('\n\n');
  const oldTokens = Math.round(old.length * perChar);
  const restTokens = memory.tokens - oldTokens;
  const [least, most] = REFLECT_SHARES;
  const share =
    target === undefined || oldTokens === 0
      ? undefined
      : Math.min(most, Math.max(least, (target - restTokens) / oldTokens));

  const reflection = await ask(
    reflectorPrompt(
      {...memory, observations: old, tokens: oldTokens},
      {share, older: Boolean(rest)},
    ),
  );

  if (!reflection.observations || reflection.tokens >= oldTokens)
    return undefined;
  const observations = rest
    ? `${reflection.observations}\n\n${rest}`
    : reflection.observations;

  const tokens = reflection.tokens + restTokens;

  return withHints(
    {...reflection, observations, tokens, workingSet: memory.workingSet},
    memory,
  );
}

/**
 * Where a batch starting at `start` ends: as many messages as fit `room` tokens, at least one turn's step. Batches end
 * where a resume could start, after tool results or before a user message, so a tool call stays with its result.
 */
function batchEnd(
  messages: readonly ModelMessage[],
  start: number,
  room: number,
): number {
  if (!Number.isFinite(room)) return messages.length;
  let size = 0;
  let end = start;
  let cut = -1;

  while (end < messages.length) {
    size += estimate(formatTranscript([messages[end]!]).length);
    end++;
    const boundary =
      end === messages.length ||
      messages[end - 1]!.role === ROLE.tool ||
      messages[end]!.role === ROLE.user;

    if (size > room && cut > start) return cut;
    if (boundary) cut = end;
  }

  return messages.length;
}

/** Tokens in this many characters, roughly; errs high. */
const estimate = (chars: number) => Math.ceil(chars / 3.5);

/**
 * What the reply's text took, without any reasoning before it: the size it adds to the log. Estimated from the text
 * when the provider doesn't tell text and reasoning apart.
 */
function textTokens(
  text: string,
  outputTokens: number,
  details: {textTokens?: number; reasoningTokens?: number} | undefined,
): number {
  if (details?.textTokens !== undefined) return details.textTokens;
  if (details?.reasoningTokens !== undefined)
    return Math.max(0, outputTokens - details.reasoningTokens);

  return outputTokens > 0
    ? Math.min(outputTokens, estimate(text.length))
    : estimate(text.length);
}

/** The new observations after the old ones; the newest hints, or the previous ones where there are none. */
function append(previous: Memory | undefined, observed: Memory): Memory {
  if (!previous) return observed;
  const observations = `${previous.observations}\n\n${observed.observations}`;

  return withHints(
    {...observed, observations, tokens: previous.tokens + observed.tokens},
    previous,
  );
}

function withHints(memory: Memory, fallback: Memory): Memory {
  const currentTask = memory.currentTask ?? fallback.currentTask;
  const suggestedResponse =
    memory.suggestedResponse ?? fallback.suggestedResponse;

  // Missing from a reply, it's unchanged: only a new one replaces it, so nothing in it is lost by leaving it out.
  const workingSet = memory.workingSet ?? fallback.workingSet;

  return {
    observations: memory.observations,
    tokens: memory.tokens,
    ...(currentTask && {currentTask}),
    ...(suggestedResponse && {suggestedResponse}),
    ...(workingSet && {workingSet}),
  };
}
