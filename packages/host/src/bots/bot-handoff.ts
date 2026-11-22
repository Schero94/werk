import {type ExtraTools, fail, ok, toolFromDef} from '@n8n-loop/core';
import type {CoreEvent, MessageIntent} from '@n8n-loop/protocol';
import {runDigest} from '@n8n-loop/protocol/host-api/automations';
import {
  MESSAGE_BOT,
  handoffText,
  replyText,
} from '@n8n-loop/protocol/host-api/bots';
import {z} from 'zod';

import type {OutgoingMessage} from '../threads/message-queue';
import type {StoredBot} from './bots';

/** How many bots one request may pass through, the first sender included. A→B→C is fine; a fourth is refused. */
export const MAX_CHAIN = 3;
/** Handoffs one turn may make, so a bot can't fan work out without end. */
export const MAX_PER_TURN = 4;
/** Answers one request may come back with, so two bots can't trade messages without end. */
export const MAX_ROUNDS = 4;

export interface HandoffDeps {
  /** The bot whose conversation this is. */
  self(): StoredBot | undefined;
  bots(): readonly StoredBot[];
  events(threadId: string): readonly CoreEvent[];
  /** Sends the message as the conversation's next turn: at once when it's idle, after its current turn when not. */
  send(threadId: string, message: OutgoingMessage): void;
}

const Input = z.object({
  bot: z.string().min(1).max(200).describe("The other bot's name"),
  message: z
    .string()
    .min(1)
    .max(8000)
    .describe(
      'What you need from it, complete on its own: it sees this message, not your conversation.',
    ),
});

type Handoff = Extract<MessageIntent, {kind: 'bot' | 'bot-reply'}>;

/** The handoff or answer that started the current turn, if one did. */
function startedBy(events: readonly CoreEvent[]): Handoff | undefined {
  const start = events.findLast(e => e.type === 'turn.started');
  const intent = start?.type === 'turn.started' ? start.intent : undefined;

  return intent?.kind === 'bot' || intent?.kind === 'bot-reply'
    ? intent
    : undefined;
}

function handoffsThisTurn(events: readonly CoreEvent[]): number {
  const start = events.findLastIndex(e => e.type === 'turn.started');

  return events
    .slice(Math.max(0, start))
    .filter(e => e.type === 'tool.started' && e.tool === MESSAGE_BOT).length;
}

/**
 * Lets a bot hand work to another: the message goes into the other bot's conversation, marked as from this one, and
 * this one carries on. The answer comes back later as a message of its own (see `handoffReply`), so the sender never
 * sits blocked while the other works or waits on the user. A request can't come back to a bot already working on it,
 * passes through at most `MAX_CHAIN` bots, and comes back at most `MAX_ROUNDS` times.
 */
export function botHandoffTools(deps: HandoffDeps): ExtraTools {
  const self = deps.self();
  if (!self) return {tools: {}};
  const others = deps.bots().filter(b => b.id !== self.id);
  if (others.length === 0) return {tools: {}};

  return {
    tools: {
      [MESSAGE_BOT]: toolFromDef({
        description: `Hand work to another of the user's bots. Use it when the work belongs to that bot's job. It works in its own conversation, with its own apps and rules, and may ask the user before it acts. You don't wait: its answer arrives later as a new message in this conversation, starting "[Answer from <name>]". After asking, tell the user in a few words who you asked and end your turn; don't guess the answer. The bots: ${others.map(b => `${b.name} (${b.job.split('\n')[0]!.slice(0, 120)})`).join('; ')}.`,
        schema: Input,
        async run(input) {
          const me = deps.self();
          if (!me) return fail('This conversation is no longer a bot.');
          const want = input.bot.trim().toLowerCase();
          const target = deps
            .bots()
            .find(b => b.id !== me.id && b.name.trim().toLowerCase() === want);

          if (!target)
            return fail(
              `There's no other bot called ${input.bot}. The bots: ${
                deps
                  .bots()
                  .filter(b => b.id !== me.id)
                  .map(b => b.name)
                  .join(', ') || 'none'
              }.`,
            );

          const mine = deps.events(me.threadId);
          const by = startedBy(mine);
          const round = by?.round ?? 0;
          const chain = [...(by?.chain ?? []), me.id];
          if (chain.includes(target.id))
            return fail(
              `${target.name} is already working on this request; it asked you. Answer it instead of asking it back.`,
            );
          if (chain.length >= MAX_CHAIN)
            return fail(
              `This request already went through ${chain.length} bots. Finish it yourself or tell the user what's missing.`,
            );
          if (round >= MAX_ROUNDS)
            return fail(
              `You and the other bots have gone back and forth ${round} times on this. Finish with what you have, or tell the user what's missing.`,
            );
          if (handoffsThisTurn(mine) > MAX_PER_TURN)
            return fail(
              `You've handed off ${MAX_PER_TURN} times this turn. Carry on with what you have.`,
            );

          deps.send(target.threadId, {
            text: handoffText(me.name, input.message),
            attachments: [],
            intent: {
              kind: 'bot',
              fromId: me.id,
              fromName: me.name,
              chain,
              ...(round > 0 && {round}),
            },
          });

          return ok(
            `Sent to ${target.name}. Its answer arrives as a new message in this conversation when it's done; end your turn now.`,
            `Asked ${target.name}`,
          );
        },
      }),
    },
  };
}

/**
 * When a bot finishes work another bot handed it, the answer to send back into the sender's conversation, as a new
 * message there. Null when the turn wasn't a handoff, the sender is gone, or the user stopped it.
 */
export function handoffReply(
  me: StoredBot,
  events: readonly CoreEvent[],
  bots: readonly StoredBot[],
): {threadId: string; message: OutgoingMessage} | null {
  const start = events.findLast(e => e.type === 'turn.started');
  const intent = start?.type === 'turn.started' ? start.intent : undefined;
  if (intent?.kind !== 'bot') return null;
  const sender = bots.find(b => b.id === intent.fromId);
  if (!sender || sender.id === me.id) return null;

  const digest = runDigest(events);
  // Stopped by the user, who chose not to have it answered; or cut off by the app closing, to be picked up later.
  if (
    digest.status === null ||
    digest.status === 'cancelled' ||
    digest.status === 'interrupted'
  )
    return null;
  const failed = digest.status !== 'completed';
  const body = failed
    ? `I couldn't finish this${digest.error ? `: ${digest.error}` : '.'}`
    : digest.answer || '(no answer)';

  return {
    threadId: sender.threadId,
    message: {
      text: replyText(me.name, body),
      attachments: [],
      intent: {
        kind: 'bot-reply',
        fromId: me.id,
        fromName: me.name,
        // The sender's place in the request, as it was when it asked.
        chain: intent.chain.slice(0, -1),
        round: (intent.round ?? 0) + 1,
        ...(failed && {failed: true}),
      },
    },
  };
}
