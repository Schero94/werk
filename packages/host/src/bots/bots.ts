import {randomUUID} from 'node:crypto';
import {join} from 'node:path';

import type {CoreEvent, PermissionRule} from '@n8n-loop/protocol';
import {nextRunAt} from '@n8n-loop/protocol/host-api/automations';
import {
  type Bot,
  type BotEarlierRun,
  type BotInput,
  type BotRoutine,
  type BotsView,
  MAX_BOT_RULES,
} from '@n8n-loop/protocol/host-api/bots';

import {writeFileAtomic} from '../stores/durable-file';
import {readJsonFile} from '../stores/json-file';
import type {OutgoingMessage} from '../threads/message-queue';
import {handoffReply} from './bot-handoff';

/** How often the scheduler looks for routines that are due. */
const TICK_MS = 30_000;

interface BotsFile {
  bots: StoredBot[];
}

/** A bot as kept; clients see all of it. */
export type StoredBot = Bot;

/** What the bots need from the rest of the host. */
export interface BotsDeps {
  dataDir: string;
  /** Makes the bot's place (a project on a folder of its own) and its conversation; returns their ids. */
  makePlace(bot: {id: string; name: string; input: BotInput}): {
    projectId: string;
    threadId: string;
    /** The icon its place got, picked for it when the input had none. */
    icon?: Bot['icon'];
  };
  /** Brings the place and conversation in line with the bot: name, icon, apps and what it may do. */
  syncPlace(bot: StoredBot): void;
  /** Deletes the place, its folder and its conversation. */
  removePlace(bot: StoredBot): void;
  /** Whether the conversation has a turn running or waiting on the user. */
  busy(threadId: string): boolean;
  /** Starts a turn in the conversation. Throws, saying why, when it can't. */
  send(threadId: string, message: OutgoingMessage): void;
  /** Sends the message as the conversation's next turn: at once when it's idle, after the current turn when not. */
  post(threadId: string, message: OutgoingMessage): void;
  /** The conversation's history. */
  events(threadId: string): readonly CoreEvent[];
  /** Tells clients the bots changed. */
  changed(): void;
  /** Whether Bots is on (its feature flag). Off, routines and handoffs wait, and nothing new can be made. */
  on(): boolean;
  now?(): number;
}

/**
 * Bots, in `bots.json` in the data folder. A bot is a name, a job and one ongoing conversation in a place of its own; its
 * routines post into that conversation on their schedules, so what it did on its own reads in line with what it was
 * asked. Read from disk on every call, like automations, so two copies of the app on one folder agree.
 */
export class Bots {
  readonly file: string;
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;

  constructor(private readonly deps: BotsDeps) {
    this.file = join(deps.dataDir, 'bots.json');
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private read(): BotsFile {
    const data = readJsonFile<Partial<BotsFile>>(this.file, {});

    return {bots: Array.isArray(data.bots) ? data.bots : []};
  }

  private update<T>(change: (data: BotsFile) => T): T {
    const data = this.read();
    const result = change(data);
    writeFileAtomic(this.file, JSON.stringify(data, null, 2));

    return result;
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
    setTimeout(() => this.tick(), 5_000).unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  view(): BotsView {
    return {
      bots: this.read().bots.toSorted((a, b) => a.createdAt - b.createdAt),
    };
  }

  /** The bot whose conversation this is, if any. */
  ofThread(threadId: string): StoredBot | undefined {
    return this.read().bots.find(b => b.threadId === threadId);
  }

  all(): readonly StoredBot[] {
    return this.read().bots;
  }

  /**
   * Sends a message the user didn't type into a bot's conversation, e.g. another bot's request or answer; it waits for
   * the turn running there, if any, and shows as unread.
   */
  deliver(threadId: string, message: OutgoingMessage): void {
    this.deps.post(threadId, message);
    this.deps.changed();
  }

  /** A turn ended in some conversation: if it was a bot doing work another bot handed it, the answer goes back. */
  onTurnFinished(threadId: string): void {
    if (!this.deps.on()) return;
    const bots = this.read().bots;
    const me = bots.find(b => b.threadId === threadId);
    if (!me) return;
    const reply = handoffReply(me, this.deps.events(threadId), bots);
    if (!reply) return;

    try {
      this.deliver(reply.threadId, reply.message);
    } catch (err) {
      console.error(`[bots] ${me.name}'s answer couldn't be sent back:`, err);
    }
  }

  /** The bot that lives in this project, if any. */
  ofProject(projectId: string): StoredBot | undefined {
    return this.read().bots.find(b => b.projectId === projectId);
  }

  /** Throws when Bots is off, for calls that would make a bot do or change something. */
  assertOn(): void {
    if (!this.deps.on())
      throw new Error('Bots is off. Turn it on in Settings → Feature flags.');
  }

  /** `earlierRuns` only when a bot takes over an automation; an edit keeps the ones it has. */
  save(id: string | null, input: BotInput, earlierRuns?: BotEarlierRun[]): Bot {
    this.assertOn();
    const now = this.now();
    const old = id ? this.read().bots.find(b => b.id === id) : undefined;
    if (id && !old) throw new Error('Bot not found.');
    const botId = old?.id ?? randomUUID();
    // A new bot's place is made before it's saved, so a bot on file always has one.
    const place =
      old ?? this.deps.makePlace({id: botId, name: input.name, input});

    const routines: BotRoutine[] = input.routines.map(r => {
      const had = r.id ? old?.routines.find(x => x.id === r.id) : undefined;
      const sameSchedule =
        had && JSON.stringify(had.schedule) === JSON.stringify(r.schedule);

      return {
        id: had?.id ?? randomUUID(),
        prompt: r.prompt,
        schedule: r.schedule,
        enabled: r.enabled,
        nextRunAt: r.enabled
          ? sameSchedule && had.enabled && had.nextRunAt !== null
            ? had.nextRunAt
            : nextRunAt(r.schedule, now)
          : null,
        lastRunAt: had?.lastRunAt ?? null,
      };
    });

    const {icon, routines: _, ...rest} = input;
    const bot: StoredBot = {
      ...rest,
      ...((icon ?? place.icon) && {icon: icon ?? place.icon}),
      id: botId,
      projectId: place.projectId,
      threadId: place.threadId,
      routines,
      ...((earlierRuns ?? old?.earlierRuns)?.length && {
        earlierRuns: earlierRuns ?? old?.earlierRuns,
      }),
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
    };

    this.update(data => {
      data.bots = old
        ? data.bots.map(b => (b.id === old.id ? bot : b))
        : [...data.bots, bot];
    });

    if (old) this.deps.syncPlace(bot);
    this.deps.changed();

    return bot;
  }

  /** Adds standing answers given on one of the bot's approval cards to its own rules, newest first. */
  remember(botId: string, rules: readonly PermissionRule[]): void {
    if (!rules.length) return;
    const key = (r: PermissionRule) => JSON.stringify(r.match);
    this.update(data => {
      const bot = data.bots.find(b => b.id === botId);
      if (!bot) return;
      const fresh = new Set(rules.map(key));
      bot.rules = [
        ...rules,
        ...(bot.rules ?? []).filter(r => !fresh.has(key(r))),
      ].slice(0, MAX_BOT_RULES);

      bot.updatedAt = this.now();
    });

    this.deps.changed();
  }

  delete(id: string): void {
    const bot = this.read().bots.find(b => b.id === id);
    if (!bot) return;
    this.update(data => {
      data.bots = data.bots.filter(b => b.id !== id);
    });

    this.deps.removePlace(bot);
    this.deps.changed();
  }

  /** Sends a routine now, whatever its schedule. */
  runRoutine(botId: string, routineId: string): void {
    this.assertOn();
    const bot = this.read().bots.find(b => b.id === botId);
    const routine = bot?.routines.find(r => r.id === routineId);
    if (!bot || !routine) throw new Error('Routine not found.');
    if (this.deps.busy(bot.threadId))
      throw new Error(`${bot.name} is busy. Try again when it's done.`);
    this.deps.send(bot.threadId, routineMessage(routine));
    this.update(data => {
      const r = data.bots
        .find(b => b.id === botId)
        ?.routines.find(x => x.id === routineId);

      if (r) r.lastRunAt = this.now();
    });

    this.deps.changed();
  }

  /**
   * Sends every routine that's due. One whose bot is busy waits for a later tick rather than being skipped, so a long
   * conversation doesn't lose the morning brief; one due while the app was closed runs once when it opens.
   */
  tick(): void {
    // Off, due routines stay due and run once it's back on.
    if (this.ticking || !this.deps.on()) return;
    this.ticking = true;

    try {
      const now = this.now();
      let sent = false;

      for (const bot of this.read().bots)
        for (const routine of bot.routines) {
          if (
            !routine.enabled ||
            routine.nextRunAt === null ||
            routine.nextRunAt > now ||
            this.deps.busy(bot.threadId)
          )
            continue;

          // Claimed before it's sent, so another copy of the app reading the file next sees it isn't due any more.
          const claimed = this.update(data => {
            const r = data.bots
              .find(b => b.id === bot.id)
              ?.routines.find(x => x.id === routine.id);

            if (!r?.enabled || r.nextRunAt === null || r.nextRunAt > now)
              return false;
            r.nextRunAt = nextRunAt(r.schedule, now);
            r.lastRunAt = now;

            return true;
          });

          if (!claimed) continue;

          try {
            this.deps.send(bot.threadId, routineMessage(routine));
            sent = true;
          } catch (err) {
            console.error(`[bots] ${bot.name}'s routine failed to run:`, err);
          }
        }

      if (sent) this.deps.changed();
    } finally {
      this.ticking = false;
    }
  }
}

function routineMessage(routine: BotRoutine): OutgoingMessage {
  return {
    text: routine.prompt,
    attachments: [],
    intent: {kind: 'routine', routineId: routine.id},
  };
}
