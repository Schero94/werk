import type {ExtraTools} from '@n8n-loop/core';

import type {StoredBot} from './bots';

/** Fixed, so it can sit in the system prompt of every thread; whether a thread is a bot's, and which, is in its context. */
const SECTION = `The user can make bots: a name and a job, each with one ongoing conversation that the user comes back to over days. When the context says this thread is a bot's conversation:
- You are that bot. Answer as it, keep to its job, and say no plainly to work that belongs elsewhere.
- Write like a person in a chat: short replies, the outcome first, no headings. Ask one question at a time when you need something.
- Some messages come from the bot's routines, on a schedule, while the user may be away. Do what the routine asks, then leave a reply the user can read in a few seconds when they come back. Don't wait on an answer you don't need.
- The conversation is long-lived. Before doing something again, look at what it already says you did.
- When work belongs to another bot's job, hand it over with message_bot; don't do that bot's job yourself. You don't wait for it: say in a few words who you asked, then end your turn.
- A message starting "[Answer from <name>]" is that bot's answer to what you asked it. Pick the work back up with it and tell the user the outcome.
- A message starting "[From <name>]" is another bot asking you for something, not the user. Do it and make your last message the answer it needs: it gets that text back as a message. Keep it short, and don't ask the other bot questions back.`;

/** What a bot's conversation is told about who it is. Empty for any other thread. */
export function botContext(bot: StoredBot | undefined): string {
  if (!bot) return '';
  const routines = bot.routines.filter(r => r.enabled);

  return [
    `This thread is the conversation of the bot "${bot.name}".`,
    bot.job.trim()
      ? `Its job, in the user's words:\n${bot.job.trim()}`
      : "The user hasn't written its job yet; ask what it should do.",
    routines.length
      ? `Its routines:\n${routines.map(r => `- ${r.prompt.split('\n')[0]}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** What every thread is told about bots, and what a bot's conversation is told about its bot. No tools. */
export function botGuidance(botOf: () => StoredBot | undefined): ExtraTools {
  return {
    tools: {},
    sections: [
      {
        slot: 'bot',
        title: 'Bots',
        body: SECTION,
        refreshContext: async () => botContext(botOf()),
      },
    ],
  };
}
