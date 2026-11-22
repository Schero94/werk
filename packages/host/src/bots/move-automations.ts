import {copyFileSync, existsSync, mkdirSync} from 'node:fs';
import {basename, join} from 'node:path';

import type {ApprovalPolicy} from '@n8n-loop/protocol';
import type {
  Automation,
  AutomationRun,
} from '@n8n-loop/protocol/host-api/automations';
import type {
  Bot,
  BotAccess,
  BotEarlierRun,
  BotInput,
} from '@n8n-loop/protocol/host-api/bots';

/** What an automation's policy meant for its apps, now that a bot's apps have limits of their own. */
const ACCESS: Record<ApprovalPolicy, BotAccess> = {
  'read-only': 'read',
  ask: 'ask',
  // Nobody watched a run, so an automation that could act without asking keeps doing so in its apps.
  auto: 'auto',
  yolo: 'auto',
};

/** Where a moved automation's files go in its bot's folder, so its routine can point at them. */
export const MOVED_FILES = 'files';

/**
 * The bot an automation becomes: named after it, with its prompt and schedule as its one routine, its project's folders
 * to work in, its apps (every enabled one, for an automation that had them all) and the same freedom to act.
 */
export function botFromAutomation(
  a: Automation,
  project: {name: string; folders: string[]} | undefined,
  enabledApps: readonly string[],
): BotInput {
  const apps = a.mcpServers ?? [...enabledApps];
  const files = (a.attachments ?? []).map(
    f => `${MOVED_FILES}/${basename(f.name)}`,
  );
  const prompt = files.length
    ? `${a.prompt}\n\nFiles for this, in your folder: ${files.join(', ')}`
    : a.prompt;

  return {
    name: a.name.slice(0, 60),
    job: [
      `Took over the "${a.name}" automation${project ? `, which worked in ${project.name}` : ''}.`,
      'Its routine runs on the same schedule: each run is a fresh request. Do what it asks, then say in a line or two what you did and anything that needs the user.',
    ].join(' '),
    mcpServers: apps,
    access: Object.fromEntries(apps.map(app => [app, ACCESS[a.policy]])),
    rules: [],
    ...(project?.folders.length && {folders: project.folders}),
    policy: a.policy,
    routines: [{prompt, schedule: a.schedule, enabled: a.enabled}],
  };
}

/** At most this many of an automation's runs go with it; it kept no more than that anyway. */
const KEEP_EARLIER = 50;

/** An automation's runs that had a thread, newest first, as its bot keeps them. */
export function earlierRuns(
  automationId: string,
  runs: readonly AutomationRun[],
): BotEarlierRun[] {
  return runs
    .filter(r => r.automationId === automationId && r.threadId)
    .toSorted((a, b) => b.startedAt - a.startedAt)
    .slice(0, KEEP_EARLIER)
    .map(r => ({
      threadId: r.threadId!,
      startedAt: r.startedAt,
      outcome: r.outcome,
      summary: r.summary,
    }));
}

export interface MoveDeps {
  automations: readonly Automation[];
  /** Every automation's runs; each moved one's go with its bot. */
  runs: readonly AutomationRun[];
  /** The automation's project, with its folders on this machine; undefined when it's gone. */
  projectOf(projectId: string): {name: string; folders: string[]} | undefined;
  enabledApps: readonly string[];
  /** Where an automation's files are kept. */
  filesDir(automationId: string): string;
  /** A bot's own folder. */
  botFolder(botId: string): string;
  /** The automations file, copied aside before anything is deleted. */
  automationsFile: string;
  saveBot(input: BotInput, earlier: BotEarlierRun[]): Bot;
  deleteAutomation(id: string): void;
  now(): number;
}

/**
 * Turns the automations into bots, then deletes them; the list as it was is kept beside `automations.json` first. One
 * that fails to become a bot stays an automation, so nothing is lost. Returns the bots made.
 */
export function moveAutomationsToBots(
  deps: MoveDeps,
  ids: readonly string[] | null,
): Bot[] {
  const picked = deps.automations.filter(a => !ids || ids.includes(a.id));
  if (!picked.length) return [];

  if (existsSync(deps.automationsFile)) {
    const backup = join(
      deps.automationsFile,
      '..',
      `automations.moved-${deps.now()}.json`,
    );

    copyFileSync(deps.automationsFile, backup);
  }

  const made: Bot[] = [];

  for (const a of picked) {
    let bot: Bot;

    try {
      bot = deps.saveBot(
        botFromAutomation(a, deps.projectOf(a.projectId), deps.enabledApps),
        earlierRuns(a.id, deps.runs),
      );
    } catch (err) {
      console.error(`[bots] couldn't move automation "${a.name}":`, err);
      continue;
    }

    copyFiles(a, deps.filesDir(a.id), deps.botFolder(bot.id));
    deps.deleteAutomation(a.id);
    made.push(bot);
  }

  return made;
}

function copyFiles(a: Automation, from: string, botDir: string) {
  if (!a.attachments?.length) return;
  const to = join(botDir, MOVED_FILES);
  mkdirSync(to, {recursive: true});

  for (const f of a.attachments) {
    const src = join(from, f.id);
    if (existsSync(src)) copyFileSync(src, join(to, basename(f.name)));
  }
}
