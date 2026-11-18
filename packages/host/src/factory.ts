import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {extname, join, relative, resolve, sep} from 'node:path';

import {
  type ExtraTools,
  fail,
  type LearnedSkills,
  ok,
  scanSkills,
  toolFromDef,
} from '@n8n-loop/core';
import {
  type Attachment,
  type CoreEvent,
  LOAD_SKILL,
  WRITE_SKILL,
} from '@n8n-loop/protocol';
import {
  DEFAULT_WATCH_HOURS,
  FACTORY_STEP_KEYS,
  FACTORY_STEPS,
  type FactoryAnswer,
  type FactoryAskKind,
  type FactoryBreakerRun,
  type FactoryCheck,
  type FactoryFile,
  type FactoryFileContent,
  type FactoryFolder,
  type FactoryPlanStep,
  type FactoryQuestion,
  type FactoryQuestionerRun,
  type FactorySettings,
  type FactorySettingsInput,
  type FactorySource,
  type FactoryStep,
  type FactoryStepKit,
  type FactoryStepRecord,
  type FactoryStepSkill,
  type FactorySkillUse,
  type FactoryView,
  type FactoryWork,
  type FactoryWorkInput,
  type FactoryWorkState,
} from '@n8n-loop/protocol/host-api/factory';

import type {AppContext} from './app-context';
import {saveAttachment} from './attachments';
import {gitRoots, moving} from './branch-sync';
import {breakerOf, MAX_BREAKS} from './factory-breaker';
import type {ChangeSize} from './factory-earned';
import {
  prBodyProblem,
  proveProblem,
  reproProblem,
  reviewProblem,
  verifyProblem,
} from './factory-gates';
import {
  isQuestioned,
  MAX_EXCHANGES,
  type QuestionerProgress,
  questionersOf,
} from './factory-questions';
import {responsibilitiesOf} from './factory-responsibilities';
import {
  FACTORY_SECTION,
  FactoryHandOffInput,
  factoryRunContext,
  FactoryStepInput,
  type StepSkill,
  watchPrompt,
} from './factory-run';
import {localRepos} from './git';
import {writeFileAtomic} from './stores/durable-file';
import * as wt from './worktrees';

/**
 * What the host keeps of a piece of work. The host, not the agent, owns where it stands: work moves on only when
 * `factory_step` accepts a step's proof.
 */
export interface StoredWork {
  id: string;
  projectId: string;
  goal: string;
  title: string;
  slug: string;
  branch: string;
  threadId: string | null;
  worktreeId: string | null;
  createdAt: number;
  updatedAt: number;
  error: string | null;
  state: FactoryWorkState;
  step: FactoryStep;
  ask: string | null;
  askKind: FactoryAskKind | null;
  checks: FactoryCheck[];
  pr: string | null;
  history: FactoryStepRecord[];
  refused: string | null;
  /** The skills Spec planned for each step. */
  plan: FactoryPlanStep[];
  /** How often the host refused the step it is on, or it was sent back to it; and the last reason. */
  tries: number;
  lastCorrection: string | null;
  /** The step was accepted and the next one starts in a turn of its own, once this one ends. */
  next: boolean;
  /** How many events the thread had when the step's turn started: subagents started after it count for the step. */
  stepFrom: number;
  /** The commit the branch started from, to see what Build changed. */
  base: string | null;
  mergedAt: number | null;
  watchUntil: number | null;
  watchAutomationId: string | null;
  source: FactorySource | null;
  /** What the user did to it: times it was sent back, times it asked for them, and whether a watch found a regression. */
  sentBack: number;
  touches: number;
  regressed: boolean;
  /** Merged by the host's own rule; why it asked though a responsibility could have merged it; the audit it was picked for. */
  autoMerged?: boolean;
  holdReason?: string | null;
  audit?: 'pending' | 'ok' | 'bad' | null;
  /** What the change touched when it reached its PR: what a responsibility's limits are learned from. */
  changed?: ChangeSize | null;
  /** What questioners asked and the agent answered; the step a questioner holds until its questions are answered. */
  questions?: FactoryQuestion[];
  questioning?: FactoryStep | null;
  /** The work's fingerprint when the open questions were last put to the agent, and how many times the questioner has read its answers at this step. */
  questionPrint?: string | null;
  exchanges?: number;
  /** Every time a questioner was sent to read a step, and how it went. */
  questionerRuns?: FactoryQuestionerRun[];
  /** Every time the breaker attacked the work, and how it went. */
  breakerRuns?: FactoryBreakerRun[];
}

/** Why a questioner left a step alone, told to the agent with the step's acceptance and kept on the work. */
interface QuestionOutcome {
  /** What to tell the agent while the step is held, or null to go on. */
  held: string | null;
  /** What the questioner did, for the agent to see in its thread when the step goes on. */
  note: string | null;
}

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, 600);

/** A learned skill a Factory step created: that step owns it. The skill itself is kept by n8n Loop. */
interface SkillOwner {
  projectId: string;
  name: string;
  step: FactoryStep;
}

interface FactoryData {
  settings: FactorySettings[];
  work: StoredWork[];
  owners: SkillOwner[];
}

/** What a step did with skills, from its thread's events. */
interface SkillActivity {
  loaded: string[];
  /** Skills it created, changed or noted on, with the action. */
  written: Map<string, string>;
}

const EVAL_CHARS = 2000;

/** Rules each step starts with when Factory is set up; the project's own from then on. */
const STARTER_RULES: Record<FactoryStep, string[]> = {
  spec: [
    'Every check in "Done when" must be something a command, a screenshot or a file can prove.',
    'Split work that would take more than a day into pieces, each with its own spec.',
  ],
  repro: [
    'Show the problem failing before anything changes: a red test or a log with the failure in it, or a screenshot named repro-… or before-…, in proof/.',
    'Install dependencies first when the worktree has no node_modules.',
    'Reproduce in the state the customer had (their settings, their version) when the goal comes from a report.',
  ],
  build: [
    'Make the smallest change that turns the red checks green.',
    'Write small, readable, modular code in the style around it: reuse existing components and patterns, put logic in hooks or modules rather than into big components, and no side effects while rendering.',
    'Ask before a trade-off the spec does not settle.',
  ],
  prove: [
    'Prove each check as close to a customer as possible: unit, then the running app, then a packaged build.',
    'When no skill can reproduce a customer situation, create one with the skill tool before going on.',
    'Run typecheck, lint and tests, and write proof/summary.md: what changed, each check with its proof, and for a change that can be seen the before and after screenshots embedded, next to the reference they should match. A person approves from it.',
    'Prove speed at a heavy user\'s size, not a demo seed: seed hundreds of threads, thousands of files, dozens of projects and MCP servers (loopctl seed scale), time the feature there and against main, and write a "## Performance" section in proof/summary.md with the dataset, p50 and p95, and the comparison.',
    'Live tests run the app under test on a throwaway home, never your own: no live MCP servers or outside services in it (only models may be real). loopctl checks this in doctor.',
    'Never leave a check skipped or code-level only: do it, or ask the user to waive it.',
  ],
  review: [
    'Review with a fresh subagent that sees only the spec, the diff and the proof.',
    'Two sections: Design (name the reference component; compare with it; flag custom styles) and Code (small, modular, readable; no side effects in render).',
    'Try to break the change; every finding is a checkbox, fixed or answered and ticked before the step ends.',
  ],
  verify: [
    'A fresh runner subagent (it can run commands and the app) reruns every proof from a clean start and must agree before the PR.',
    'Anything it could not run stops the step, unless the user waived it.',
  ],
  pr: [
    'Put the spec, the checks and proof/summary.md in the PR description, with the screenshots embedded so it can be approved from the page.',
    'Commit the proof (git ignores *.log), and make sure the branch holds only this work.',
  ],
  merge: [
    'Push the branch before merging, so its last log entry goes with it.',
  ],
};

const MEMORY = `# Factory memory

Factory's own memory for this project, kept apart from n8n Loop's. Lessons that should change how every piece of work is done: never-again rules, how to verify things here, facts about the codebase. Factory reads this and every merged piece's lessons.md; edit it by hand.
`;

const README = `# .factory

Factory works one goal at a time, each in its own worktree and branch, and commits what it did here:

- \`steps/<step>/RULES.md\`: what each step must do. Steps: ${FACTORY_STEPS.map(s => s.key).join(', ')}.
- Skills aren't here: n8n Loop keeps them with the project's memory, so every piece sees a fix at once. A step owns the skills it created; any step can borrow them. Each piece's \`log.md\` names the skills every step loaded.
- \`memory.md\`: Factory's own memory for this project, written by you.
- \`work/<slug>/\`: one piece of work: \`spec.md\`, \`log.md\` (written by the host as each step's proof is accepted), \`mistakes.md\`, \`lessons.md\` and \`proof/\`.

Each piece writes only its own folder, so pieces on different branches never conflict here. Factory's memory is \`memory.md\` plus the \`lessons.md\` of every merged piece.
`;

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

const MEMORY_LIMIT = 12_000;
const WATCH_TICK_MS = 60_000;

const stepLabel = (k: FactoryStep) =>
  FACTORY_STEPS.find(s => s.key === k)?.label ?? k;

function nextStep(k: FactoryStep): FactoryStep {
  const i = FACTORY_STEP_KEYS.indexOf(k);

  return FACTORY_STEP_KEYS[i + 1] ?? k;
}

function slugOf(goal: string): string {
  const words = goal
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .join('-');

  return `${words || 'work'}-${randomUUID().slice(0, 4)}`;
}

function titleOf(goal: string): string {
  const line = (goal.trim().split('\n')[0] ?? '').trim();

  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/** The remote's default branch, as `origin/main`, brought up to date when it can be; undefined when there is none. */
async function remoteDefault(root: string): Promise<string | undefined> {
  const def = await localRepos.defaultBranch(root);
  if (!def) return undefined;
  await localRepos.git(root, ['fetch', 'origin', def]).catch(() => undefined);
  const ref = `origin/${def}`;

  return (await localRepos.remoteBranchExists(root, ref)) ? ref : undefined;
}

/** The description of a pull request, from the GitHub CLI; null when it can't be read (no `gh`, no sign-in, not GitHub). */
function prBody(url: string, cwd: string): Promise<string | null> {
  return new Promise(resolvePromise =>
    execFile(
      'gh',
      ['pr', 'view', url, '--json', 'body', '--jq', '.body'],
      {cwd, timeout: 20_000},
      (err, out) => resolvePromise(err ? null : out),
    ),
  );
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function dirNames(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/** Every file under a folder, relative to it; at most a few hundred. */
function filesUnder(dir: string): FactoryFile[] {
  const out: FactoryFile[] = [];

  const walk = (d: string) => {
    for (const name of dirNames(d)) {
      if (out.length >= 300) return;
      const full = join(d, name);
      const s = statSync(full, {throwIfNoEntry: false});
      if (!s) continue;
      if (s.isDirectory()) walk(full);
      else
        out.push({
          path: relative(dir, full).split(sep).join('/'),
          size: s.size,
        });
    }
  };

  walk(dir);

  return out;
}

/** A path the agent gave, inside the work's folder, or null when it points outside it. */
function inside(dir: string, path: string): string | null {
  const full = resolve(dir, path);

  return full.startsWith(resolve(dir) + sep) ? full : null;
}

/** The skills a step loaded and wrote, from the thread's events since it began. */
function skillActivity(events: readonly CoreEvent[]): SkillActivity {
  const calls = new Map<string, {name: string; action: string}>();
  const loaded: string[] = [];
  const written = new Map<string, string>();

  for (const e of events) {
    if (
      e.type === 'tool.started' &&
      (e.tool === LOAD_SKILL || e.tool === WRITE_SKILL)
    ) {
      const input = (e.input ?? {}) as {name?: unknown; action?: unknown};
      if (typeof input.name !== 'string') continue;
      calls.set(e.callId, {
        name: input.name.trim(),
        action: e.tool === LOAD_SKILL ? 'load' : String(input.action ?? ''),
      });
    } else if (e.type === 'tool.finished') {
      const call = calls.get(e.callId);
      if (!call || !e.ok) continue;
      if (call.action === 'load') {
        if (!loaded.includes(call.name)) loaded.push(call.name);
      } else if (call.action !== 'history') written.set(call.name, call.action);
    }
  }

  return {loaded, written};
}

function rulesOf(base: string, step: FactoryStep): string[] {
  return readText(join(base, 'steps', step, 'RULES.md'))
    .split('\n')
    .filter(l => l.startsWith('- '))
    .map(l => l.slice(2).trim());
}

/** Every piece's file of one name in `<base>/work/*`, newest folder first, each under its slug. */
function gathered(base: string, file: string): string {
  return dirNames(join(base, 'work'))
    .map(slug => {
      const path = join(base, 'work', slug, file);
      const text = readText(path).trim();
      const at = statSync(path, {throwIfNoEntry: false})?.mtimeMs ?? 0;

      return {slug, text, at};
    })
    .filter(x => x.text)
    .sort((a, b) => b.at - a.at)
    .map(x => `## ${x.slug}\n\n${x.text.replace(/^# .*\n+/, '')}`)
    .join('\n\n');
}

/** Old records, from before the host kept where work stands, get where they stood. */
function normalize(w: Partial<StoredWork> & {id: string}): StoredWork {
  return {
    projectId: '',
    goal: '',
    title: '',
    slug: '',
    branch: '',
    threadId: null,
    worktreeId: null,
    createdAt: 0,
    updatedAt: w.createdAt ?? 0,
    error: null,
    state: 'running',
    step: 'spec',
    ask: null,
    askKind: null,
    checks: [],
    pr: null,
    history: [],
    refused: null,
    plan: [],
    tries: 0,
    lastCorrection: null,
    next: false,
    stepFrom: 0,
    base: null,
    mergedAt: null,
    watchUntil: null,
    watchAutomationId: null,
    source: null,
    sentBack: 0,
    touches: 0,
    regressed: false,
    ...w,
  };
}

function settingsOf(s: Partial<FactorySettings> & {projectId: string}) {
  return {
    enabled: false,
    merge: 'ask' as const,
    modelId: null,
    ...s,
    watchHours: s.watchHours ?? DEFAULT_WATCH_HOURS,
    steps: s.steps ?? [],
  };
}

export class Factory {
  private readonly dataFile: string;
  private timer: NodeJS.Timeout | undefined;
  private changed: NodeJS.Timeout | undefined;
  /** Each piece's files, read again only when its thread changed. */
  private readonly files = new Map<
    string,
    {at: number; files: FactoryFile[]}
  >();
  /** Questioners reading now, by work id and start: a stored run still `reading` that isn't here was cut off. */
  private readonly reading = new Set<string>();

  constructor(private readonly ctx: AppContext) {
    this.dataFile = join(ctx.env.dataDir, 'factory.json');
  }

  /** Ends watches whose window is over and checks the responsibilities that are due, every minute. */
  startWatching(): void {
    this.timer = setInterval(() => this.tick(), WATCH_TICK_MS);
    this.timer.unref();
    setTimeout(() => this.tick(), 5_000).unref();
  }

  stopWatching(): void {
    clearInterval(this.timer);
    clearTimeout(this.changed);
  }

  /** Every piece of work as the host keeps it, for the numbers and the monitor. */
  stored(): StoredWork[] {
    return this.read().work;
  }

  /** A watch found a regression after this merged: it doesn't count as clean. */
  regressed(id: string): void {
    this.update(id, w => {
      w.regressed = true;
    });
  }

  private read(): FactoryData {
    try {
      const data = JSON.parse(
        readFileSync(this.dataFile, 'utf8'),
      ) as Partial<FactoryData>;

      return {
        settings: (data.settings ?? []).map(settingsOf),
        work: (data.work ?? []).map(normalize),
        owners: data.owners ?? [],
      };
    } catch {
      return {settings: [], work: [], owners: []};
    }
  }

  private write(data: FactoryData): void {
    writeFileAtomic(this.dataFile, JSON.stringify(data, null, 2));
    this.ctx.events.push('factoryChanged', null);
  }

  /** Reads, lets `change` edit one piece of work, and saves it. */
  private update(
    id: string,
    change: (w: StoredWork) => void,
  ): StoredWork | undefined {
    const data = this.read();
    const w = data.work.find(x => x.id === id);
    if (!w) return undefined;
    change(w);
    w.updatedAt = Date.now();
    this.write(data);

    return w;
  }

  /** A project's settings, with Factory's defaults for what it hasn't set. */
  settingsOf(projectId: string): FactorySettings {
    return this.config(projectId) ?? settingsOf({projectId});
  }

  private config(projectId: string): FactorySettings | undefined {
    return this.read().settings.find(s => s.projectId === projectId);
  }

  private byThread(threadId: string): StoredWork | undefined {
    const id = this.ctx.store.thread(threadId)?.factoryWorkId;

    return id ? this.read().work.find(w => w.id === id) : undefined;
  }

  /** The project's main checkout: its first git repository. */
  private async root(projectId: string): Promise<string | null> {
    const p = this.ctx.store.project(projectId);
    if (!p) throw new Error('That project is gone.');

    return (await gitRoots(p))[0] ?? null;
  }

  /** The worktree's first repository, where the work's branch is checked out. */
  private treeDir(w: StoredWork): string | null {
    if (!w.worktreeId) return null;
    const tree = this.ctx.store
      .project(w.projectId)
      ?.worktrees?.find(x => x.id === w.worktreeId);

    return tree?.repos[0]?.path ?? null;
  }

  private folderRel(w: StoredWork): string {
    return `.factory/work/${w.slug}`;
  }

  /** The folder a piece of work keeps its files in, in its worktree. */
  private workDir(w: StoredWork): string | null {
    const tree = this.treeDir(w);

    return tree ? join(tree, this.folderRel(w)) : null;
  }

  private filesOf(w: StoredWork, dir: string | null): FactoryFile[] {
    if (!dir) return [];
    const at = Math.max(
      w.updatedAt,
      (w.threadId && this.ctx.store.thread(w.threadId)?.updatedAt) || 0,
    );

    const cached = this.files.get(w.id);
    // A running thread writes files without changing its record; read those again.
    const running = !!w.threadId && this.ctx.threads.running(w.threadId);
    if (cached && cached.at === at && !running) return cached.files;
    const files = filesUnder(dir);
    this.files.set(w.id, {at, files});

    return files;
  }

  private present(w: StoredWork): FactoryWork {
    const status = w.threadId ? this.ctx.threads.status(w.threadId) : 'idle';
    let {state, ask, askKind} = w;

    // The thread knows when it's running or waiting on an answer; work that should be running but whose thread
    // stopped without finishing its step stopped short, so the user has to look.
    if (w.error) {
      state = 'failed';
      ask = null;
      askKind = null;
    } else if (state === 'running' && status === 'waiting') {
      state = 'needs-you';
      askKind = 'question';
      ask = 'It asked you something in its thread.';
    } else if (state === 'running' && status === 'idle' && !w.next) {
      state = 'needs-you';
      askKind = 'stopped';
      ask = `It stopped during ${stepLabel(w.step)} without finishing it.`;
    } else if (state === 'needs-you' && status === 'running') {
      state = 'running';
    }

    const thread = w.threadId ? this.ctx.store.thread(w.threadId) : undefined;
    const {
      next: _next,
      stepFrom: _from,
      base: _base,
      mergedAt: _merged,
      tries: _tries,
      lastCorrection: _last,
      sentBack: _sent,
      touches: _touches,
      regressed: _regressed,
      ...rest
    } = w;

    // A run left reading by a quit or a stopped turn never finished: say so rather than show it reading forever.
    const questionerRuns = w.questionerRuns?.map(r =>
      r.outcome === 'reading' && !this.reading.has(`${w.id}:${r.at}`)
        ? {
            ...r,
            outcome: 'failed' as const,
            error:
              'Stopped before it finished: the app quit or the turn was stopped.',
          }
        : r,
    );

    const breakerRuns = w.breakerRuns?.map(r =>
      r.outcome === 'attacking' && !this.reading.has(`${w.id}:break:${r.at}`)
        ? {
            ...r,
            outcome: 'failed' as const,
            error:
              'Stopped before it finished: the app quit or the turn was stopped.',
          }
        : r,
    );

    return {
      ...rest,
      ...(questionerRuns && {questionerRuns}),
      ...(breakerRuns && {breakerRuns}),
      updatedAt: Math.max(w.updatedAt, thread?.updatedAt ?? 0),
      state,
      ask: state === 'needs-you' ? ask : null,
      askKind: state === 'needs-you' ? askKind : null,
      files: this.filesOf(w, this.workDir(w)),
    };
  }

  view(): FactoryView {
    const data = this.read();

    return {
      settings: data.settings,
      work: data.work
        .filter(w => this.ctx.store.project(w.projectId))
        .map(w => this.present(w))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    };
  }

  async save(
    projectId: string,
    input: FactorySettingsInput,
  ): Promise<FactoryView> {
    if (input.enabled) await this.setUp(projectId);
    const data = this.read();
    const old = data.settings.find(s => s.projectId === projectId);
    data.settings = [
      ...data.settings.filter(s => s.projectId !== projectId),
      settingsOf({...old, ...input, projectId}),
    ];

    this.write(data);

    return this.view();
  }

  /** Writes `.factory/` into the project's main checkout, keeping whatever is already there. */
  private async setUp(projectId: string): Promise<void> {
    const root = await this.root(projectId);
    if (!root)
      throw new Error(
        "Factory works in git worktrees, and none of this project's folders is a git repository.",
      );

    const base = join(root, '.factory');

    const put = (path: string, text: string) => {
      const file = join(base, path);
      if (existsSync(file)) return;
      mkdirSync(join(file, '..'), {recursive: true});
      writeFileSync(file, text);
    };

    put('README.md', README);
    put('memory.md', MEMORY);

    for (const s of FACTORY_STEPS) {
      put(
        `steps/${s.key}/RULES.md`,
        `# ${s.label}\n\n${s.does}\n\n${STARTER_RULES[s.key].map(r => `- ${r}`).join('\n')}\n`,
      );
    }
  }

  async folder(projectId: string): Promise<FactoryFolder> {
    const root = await this.root(projectId);
    const base = root ? join(root, '.factory') : null;
    const exists = !!base && existsSync(base);
    const skills = await this.skillsFor(projectId);
    const data = this.read();
    const borrowers = (name: string, owner: FactoryStep) => [
      ...new Set(
        data.work
          .filter(w => w.projectId === projectId)
          .flatMap(w => w.history)
          .filter(h => h.step !== owner && h.skills?.some(s => s.name === name))
          .map(h => h.step),
      ),
    ];

    const steps: FactoryStepKit[] = FACTORY_STEPS.map(s => ({
      step: s.key,
      rules: base ? rulesOf(base, s.key) : [],
      skills: skills
        .filter(x => x.step === s.key)
        .map((x): FactoryStepSkill => ({
          name: x.name,
          description: x.description,
          version: x.version,
          used: x.used,
          corrected: x.corrected,
          borrowedBy: borrowers(x.name, s.key),
        })),
    }));

    return {
      projectId,
      exists,
      root,
      steps,
      learning: !!this.ctx.learnedFor(projectId),
      memory: base ? this.memoryOf(base) : '',
      mistakes: base ? gathered(base, 'mistakes.md') : '',
    };
  }

  /** Factory's memory in the main checkout: `memory.md`, then every merged piece's lessons. */
  private memoryOf(base: string): string {
    const lessons = gathered(base, 'lessons.md');
    const text = [readText(join(base, 'memory.md')).trim(), lessons]
      .filter(Boolean)
      .join('\n\n# Lessons from merged work\n\n');

    return text.length > MEMORY_LIMIT
      ? `${text.slice(0, MEMORY_LIMIT)}\n…`
      : text;
  }

  /**
   * A new worktree on `factory/<slug>`, with the main checkout's `.factory/` in it, and a thread working the goal there,
   * starting with Spec.
   */
  async start(
    input: FactoryWorkInput,
    source: FactorySource | null = null,
  ): Promise<FactoryWork> {
    const {ctx} = this;
    const {store} = ctx;
    const config = this.config(input.projectId);

    if (!config?.enabled)
      throw new Error('Factory is off for this project. Turn it on first.');

    const model = this.modelFor(config, 'spec');
    // Throws, saying why, when the project has no folder or the model has no key.
    ctx.runtime(input.projectId, null);

    const root = await this.root(input.projectId);
    const project = store.project(input.projectId);
    if (!project) throw new Error('That project is gone.');
    const roots = await gitRoots(project);
    if (!root || roots.length === 0)
      throw new Error("None of this project's folders is a git repository.");

    const slug = slugOf(input.goal);
    const branch = `factory/${slug}`;
    const title = titleOf(input.goal);
    const worktreeId = randomUUID();
    let base: string | null = null;

    if (moving.has(input.projectId))
      throw new Error(
        'Another worktree operation on this project is still running.',
      );
    moving.add(input.projectId);

    try {
      const repos = await wt.createWorktrees(
        roots,
        join(ctx.env.dataDir, 'worktrees', input.projectId, worktreeId),
        branch,
        // From what is on the remote, not the checkout's own commits: those aren't this work, and the PR would carry them.
        await remoteDefault(root),
      );

      store.addWorktree(input.projectId, {
        id: worktreeId,
        name: title,
        createdAt: Date.now(),
        repos,
      });

      const tree = repos[0]?.path;
      base = tree ? await localRepos.headCommit(tree).catch(() => null) : null;

      // Uncommitted setup isn't in the new branch yet; the work starts from the same rules either way.
      const from = join(root, '.factory');
      const into = tree && join(tree, '.factory');
      if (into && existsSync(from))
        cpSync(from, into, {
          recursive: true,
          force: false,
          filter: src => !resolve(src).startsWith(join(from, 'work') + sep),
        });
    } finally {
      moving.delete(input.projectId);
    }

    const id = randomUUID();
    const thread = store.createThread(
      input.projectId,
      title,
      model.id,
      worktreeId,
      'local',
      {factoryWorkId: id},
    );

    const now = Date.now();
    const work = normalize({
      id,
      projectId: input.projectId,
      goal: input.goal,
      title,
      slug,
      branch,
      threadId: thread.id,
      worktreeId,
      createdAt: now,
      updatedAt: now,
      base,
      source,
    });

    const data = this.read();
    data.work.push(work);
    this.write(data);

    const dir = store.attachmentsDir(thread.id);
    const saved = (input.attachments ?? []).map(a =>
      saveAttachment(dir, a, ctx.env.images),
    );

    this.begin(work.id, input.goal, 0, saved);
    ctx.broadcastWorkspace();

    return this.present(this.read().work.find(w => w.id === id) ?? work);
  }

  private modelFor(config: FactorySettings, step: FactoryStep) {
    const {settings} = this.ctx;
    const own = config.steps.find(s => s.step === step)?.modelId;
    const model =
      (own && settings.model(own)) ||
      (config.modelId
        ? settings.model(config.modelId)
        : settings.modelFor(null));

    if (!model)
      throw new Error(
        config.modelId
          ? "Factory's model was removed from Settings."
          : 'There is no model to run Factory on. Add one in Settings.',
      );

    return model;
  }

  /**
   * Starts the turn for the step the work is on, once the thread's last turn has wound down: on the step's model,
   * with the step's MCP servers, in a session rebuilt so its context names the step.
   */
  private begin(
    id: string,
    text: string,
    tries = 0,
    attachments: Attachment[] = [],
  ): void {
    const w = this.read().work.find(x => x.id === id);
    if (!w?.threadId || !this.ctx.store.thread(w.threadId)) return;
    const threadId = w.threadId;

    if (this.ctx.threads.running(threadId)) {
      if (tries < 100)
        setTimeout(
          () => this.begin(id, text, tries + 1, attachments),
          100,
        ).unref();

      return;
    }

    try {
      const config = this.config(w.projectId);
      if (!config) throw new Error('Factory is off for this project.');
      const model = this.modelFor(config, w.step);
      const own = config.steps.find(s => s.step === w.step);

      // Each step starts clean: what the last step set is cleared when this one sets nothing.
      this.ctx.store.updateThread(threadId, {
        modelId: model.id,
        mcpServers: own?.mcpServers ?? undefined,
        // Factory's effort is for Factory's model: a step on a model of its own runs at that model's unless it picks one.
        effort:
          own?.effort ??
          (own?.modelId ? undefined : config.effort) ??
          undefined,
        policy: own?.policy ?? undefined,
        network: own?.network ?? undefined,
      });

      this.ctx.threads.invalidate(threadId);
      this.update(id, x => {
        x.next = false;
        x.state = 'running';
        x.ask = null;
        x.askKind = null;
        x.stepFrom = this.ctx.threads.peekEvents(threadId).length;
      });

      this.ctx.startTurn(threadId, {text, attachments});
    } catch (err) {
      this.update(id, x => {
        x.next = false;
        x.state = 'needs-you';
        x.askKind = 'stopped';
        x.ask = `Couldn't start ${stepLabel(x.step)}: ${err instanceof Error ? err.message : String(err)}`;
      });
    }
  }

  /** A tool finished in a Factory thread: it may have written proof, so the page reads the work's files again, at most once a second. */
  onThreadEvent(threadId: string, event: CoreEvent): void {
    if (event.type !== 'tool.finished' || !this.isFactoryThread(threadId))
      return;
    if (this.changed) return;
    this.changed = setTimeout(() => {
      this.changed = undefined;
      this.ctx.events.push('factoryChanged', null);
    }, 1_000);

    this.changed.unref();
  }

  /** A Factory thread's turn ended: when its step was accepted, the next one starts. */
  onTurnFinished(threadId: string): void {
    const w = this.byThread(threadId);
    if (!w) return;
    this.files.delete(w.id);
    if (w.next && w.state === 'running')
      this.begin(w.id, `Go on with ${stepLabel(w.step)}.`);
    else this.ctx.events.push('factoryChanged', null);
  }

  /** The user's answer to what the work waits on, from the Factory page. */
  answer(id: string, input: FactoryAnswer): FactoryWork {
    const stored = this.read().work.find(w => w.id === id);
    if (!stored) throw new Error('That work is gone.');
    const shown = this.present(stored);
    if (shown.state !== 'needs-you' || !shown.askKind)
      throw new Error("It isn't waiting on you.");
    const note = input.note ? `\n\nThe user's note: ${input.note}` : '';
    let text: string;

    if (shown.askKind !== 'question')
      this.update(id, w => {
        w.touches += 1;
        if (!input.approve) w.sentBack += 1;
      });

    switch (shown.askKind) {
      case 'question':
        throw new Error('It asked in its thread. Answer it there.');
      case 'spec':
        text = input.approve
          ? `The user approved the spec. Go on with Repro.${note}`
          : `The user sent the spec back.${note}\n\nChange spec.md, the checks and the plan, then finish Spec again.${this.blame(stored, ['spec'], `The user sent the spec back.${note}`)}`;

        this.update(id, w => {
          if (input.approve) w.step = 'repro';
        });

        if (!input.approve)
          void questionersOf(this.ctx).learn(
            stored,
            `The user sent the spec back.${note}`,
          );

        break;
      case 'merge':
        text = input.approve
          ? `The user approved merging. Merge it.${note}`
          : `The user didn't approve the merge.${note}\n\nAddress it, then go through the steps again from Build.${this.blame(stored, ['build', 'prove', 'review', 'verify'], `The user sent the merge back.${note}`)}`;

        this.update(id, w => {
          w.step = input.approve ? 'merge' : 'build';
        });

        if (!input.approve) {
          responsibilitiesOf(this.ctx).outcome(
            id,
            'sent-back',
            `The user sent the merge back.${note}`,
          );

          void questionersOf(this.ctx).learn(
            stored,
            `The user sent the merge back.${note}`,
          );

          void this.logMistake(
            stored,
            'merge',
            `The user sent the merge back.${note}`,
          );
        }

        break;
      case 'stopped':
        text = `Go on with ${stepLabel(stored.step)}.${note}`;

        // Their go-ahead is a fresh budget for the step.
        this.update(id, w => {
          w.tries = 0;
        });

        break;
    }

    this.begin(id, text);

    return this.present(this.read().work.find(w => w.id === id) ?? stored);
  }

  /** The user's verdict on a merge the host made on its own, picked out for an audit. A bad one drops the ladder. */
  audit(id: string, good: boolean, note?: string): FactoryWork {
    const w = this.read().work.find(x => x.id === id);
    if (!w) throw new Error('That work is gone.');
    if (w.audit !== 'pending')
      throw new Error("It isn't waiting for an audit.");

    this.update(id, x => {
      x.audit = good ? 'ok' : 'bad';
    });

    if (!good) {
      responsibilitiesOf(this.ctx).outcome(
        id,
        'audit-bad',
        `An audit of a merge made without asking found a problem.${note ? ` ${note}` : ''}`,
      );

      void questionersOf(this.ctx).learn(
        w,
        `An audit of a merge made without asking found a problem.${note ? ` ${note}` : ''}`,
      );

      void this.logMistake(
        w,
        'merge',
        `An audit of a merge made without asking found a problem.${note ? ` ${note}` : ''}`,
      );
    }

    return this.present(this.read().work.find(x => x.id === id) ?? w);
  }

  /** Every skill a Factory thread in the project sees, with the step that owns it and how its uses went. */
  private async skillsFor(projectId: string): Promise<StepSkill[]> {
    const learned = this.ctx.learnedFor(projectId);
    const all = await scanSkills(
      this.ctx.mcpProject(projectId)?.dirs ?? [],
      undefined,
      this.ctx.env.appSkillsDir,
      learned?.dir,
    ).catch(() => new Map<string, never>());

    const owners = this.read().owners.filter(o => o.projectId === projectId);

    return Promise.all(
      [...all.values()].map(async s => {
        const runs = learned ? await learned.runs(s.name).catch(() => []) : [];
        const corrected = runs.filter(r => r.outcome === 'corrected');
        const version =
          learned && s.scope === 'learned'
            ? await learned.version(s.name).catch(() => 0)
            : 0;

        const last = corrected.at(-1)?.steer;

        return {
          step: owners.find(o => o.name === s.name)?.step ?? null,
          name: s.name,
          description: s.description,
          version,
          used: runs.length - corrected.length,
          corrected: corrected.length,
          ...(last && {lastCorrection: last}),
        };
      }),
    );
  }

  /** The skill activity of the step the work is on. */
  private activity(w: StoredWork): SkillActivity {
    return w.threadId
      ? skillActivity(this.ctx.threads.peekEvents(w.threadId).slice(w.stepFrom))
      : {loaded: [], written: new Map()};
  }

  /** Skills the step created belong to it, from then on. */
  private own(w: StoredWork, activity: SkillActivity): void {
    const made = [...activity.written]
      .filter(([, action]) => action === 'create')
      .map(([name]) => name);

    if (!made.length) return;
    const data = this.read();

    for (const name of made)
      if (
        !data.owners.some(o => o.projectId === w.projectId && o.name === name)
      )
        data.owners.push({projectId: w.projectId, name, step: w.step});

    this.write(data);
  }

  /** What the step loaded, with versions and the step each borrowed one came from. */
  private async uses(
    w: StoredWork,
    activity: SkillActivity,
    store: LearnedSkills | undefined,
  ): Promise<FactorySkillUse[]> {
    const owners = this.read().owners.filter(o => o.projectId === w.projectId);

    return Promise.all(
      activity.loaded.map(async name => {
        const from = owners.find(o => o.name === name)?.step;

        return {
          name,
          version: store ? await store.version(name).catch(() => 0) : 0,
          ...(from && from !== w.step && {from}),
          ...(activity.written.has(name) && {changed: true}),
        };
      }),
    );
  }

  /**
   * How the skills went, for n8n Loop's daily pass over them: accepted first time is `used`; refused, disagreed with or
   * sent back is `corrected`, with why. Each use is also kept as a real case to check later versions against.
   */
  private async logUses(
    w: StoredWork,
    step: FactoryStep,
    uses: FactorySkillUse[],
    outcome: 'used' | 'corrected',
    why: string | null,
  ): Promise<void> {
    const store = this.ctx.learnedFor(w.projectId);
    if (!store || !w.threadId) return;
    const at = Date.now();
    const task = `Factory ${stepLabel(step)} for: ${w.goal}`.slice(
      0,
      EVAL_CHARS,
    );

    const steer = why?.slice(0, 500);

    for (const u of uses)
      try {
        await store.logRun(u.name, {
          at,
          threadId: w.threadId,
          version: u.version,
          outcome,
          ...(steer && {steer}),
          ...(u.changed && {changed: true}),
        });

        await store.addEval(u.name, {
          at,
          threadId: w.threadId,
          task,
          outcome,
          ...(steer && {steer}),
        });
      } catch (err) {
        console.warn(`[factory] could not record a use of ${u.name}:`, err);
      }
  }

  /** Later steps found an earlier one's work wrong: the skills it used get a correction, and are named for fixing. */
  private blame(w: StoredWork, steps: FactoryStep[], why: string): string {
    const named: string[] = [];

    for (const step of steps) {
      const r = w.history.findLast(h => h.step === step);
      if (!r?.skills?.length) continue;
      void this.logUses(w, step, r.skills, 'corrected', why);
      named.push(...r.skills.map(s => `${s.name} (${stepLabel(step)})`));
    }

    return named.length
      ? `\n\nThe skills behind that work: ${named.join(', ')}. Where one led you wrong or missed this, fix it with the skill tool (note, or update with a reason) as you go.`
      : `\n\nNo skill was behind that work. If what was missing will come up again, create one with the skill tool as you go.`;
  }

  /** `factory_step`: checks a step's proof and, when it holds, records the step and moves the work on. */
  async finishStep(
    threadId: string,
    input: FactoryStepInput,
  ): Promise<{ok: true; message: string} | {ok: false; message: string}> {
    const w = this.byThread(threadId);
    if (!w) return {ok: false, message: "This thread isn't Factory work."};
    if (w.next)
      return {
        ok: false,
        message: `${stepLabel(w.step)} starts in a turn of its own. End your turn now.`,
      };
    if (w.state !== 'running')
      return {
        ok: false,
        message: 'It waits for the user on the Factory page. End your turn.',
      };
    if (input.step !== w.step)
      return {
        ok: false,
        message: `You are on ${stepLabel(w.step)}, not ${stepLabel(input.step)}.`,
      };

    const dir = this.workDir(w);
    const tree = this.treeDir(w);
    if (!dir || !tree)
      return {ok: false, message: "The work's worktree is gone."};

    const activity = this.activity(w);
    this.own(w, activity);
    const problem = await this.check(w, input, dir, tree);

    if (problem) {
      this.update(w.id, x => {
        x.refused = problem;
        x.tries += 1;
        x.lastCorrection = problem;
      });

      await this.logMistake(
        w,
        w.step,
        `The host refused ${stepLabel(w.step)}: ${problem}`,
      );

      // A responsibility's budget: too many refusals and the work stops for the user instead of trying on.
      const cap = responsibilitiesOf(this.ctx).maxTries(w);

      if (cap && w.tries + 1 >= cap) {
        this.update(w.id, x => {
          x.state = 'needs-you';
          x.askKind = 'stopped';
          x.ask = `${stepLabel(w.step)} was refused ${w.tries + 1} times, the limit for this responsibility. Last: ${problem}`;
        });

        return {
          ok: false,
          message: `${problem}\n\nThat was refusal ${w.tries + 1}, the limit. The work now waits for the user; end your turn.`,
        };
      }

      return {ok: false, message: problem};
    }

    const thread = this.ctx.store.thread(threadId);
    const model = this.ctx.settings.model(thread?.modelId)?.name ?? null;

    // A questioner reads the step before the host accepts it; its questions hold the step until they are answered.
    const {held, note: asked} = await this.question(w, input, dir, tree);
    if (held) return {ok: false, message: held};

    // Proven work faces the breaker before Review: when it breaks it, the work goes back to Build.
    const attack =
      input.step === 'prove'
        ? await this.attack(w, dir, tree)
        : {sent: null, note: null};

    if (attack.sent) return {ok: true, message: attack.sent};
    const note = [asked, attack.note].filter(Boolean).join('\n\n') || null;

    const proof = [
      ...(input.proof ?? []),
      ...(input.step === 'prove'
        ? (input.checks ?? []).flatMap(c => (c.proof ? [c.proof] : []))
        : []),
    ];

    const uses = await this.uses(w, activity, this.ctx.learnedFor(w.projectId));

    // Whether the host may merge on its own is decided here, from what the change is, not by the agent.
    const responsibilities = responsibilitiesOf(this.ctx);
    const decision =
      input.step === 'pr'
        ? await responsibilities.decide(w, tree)
        : {auto: false, hold: null, changed: null};

    const record: FactoryStepRecord = {
      step: w.step,
      at: Date.now(),
      model,
      summary: input.summary,
      proof: [...new Set(proof)],
      ...(input.step === 'verify' &&
        input.confidence && {confidence: input.confidence}),
      ...(uses.length && {skills: uses}),
      ...(w.tries && {tries: w.tries}),
    };

    await this.writeLog(w, tree, record);
    await this.logUses(
      w,
      w.step,
      uses,
      w.tries ? 'corrected' : 'used',
      w.lastCorrection,
    );

    const config =
      this.config(w.projectId) ?? settingsOf({projectId: w.projectId});

    let message =
      'Accepted. End your turn now: the next step starts in a turn of its own.';

    const updated = this.update(w.id, x => {
      x.refused = null;
      x.tries = 0;
      x.lastCorrection = null;
      x.history.push(record);

      if (input.step === 'spec') {
        x.checks = (input.checks ?? []).map(c => ({text: c.text}));
        x.plan = (input.plan ?? []).map(p => ({
          step: p.step,
          skills: p.skills,
          write: p.write ?? [],
        }));
      }

      if (input.step === 'prove') x.checks = this.proven(x.checks, input);
      if (input.pr) x.pr = input.pr;

      switch (input.step) {
        case 'spec':
          x.state = 'needs-you';
          x.askKind = 'spec';
          x.ask = 'Approve the spec';
          message =
            'Accepted. The user approves the spec on the Factory page; end your turn now.';

          break;
        case 'verify':
          if (input.verdict === 'disagree') {
            x.step = 'build';
            x.next = true;
            message =
              'Recorded. Verify disagreed, so the work goes back to Build in a turn of its own. Log what went wrong in mistakes.md, then end your turn.';
          } else {
            x.step = 'pr';
            x.next = true;
          }

          break;
        case 'pr':
          x.step = 'merge';

          x.holdReason = decision.hold;
          x.changed = decision.changed;

          if (config.merge === 'auto' || decision.auto) {
            x.next = true;
            x.autoMerged = true;
            if (decision.auto && responsibilities.sampled(x))
              x.audit = 'pending';
          } else {
            x.state = 'needs-you';
            x.askKind = 'merge';
            x.ask = 'Merge it?';
            message =
              'Accepted. The user approves the merge on the Factory page; end your turn now.';
          }

          break;
        case 'merge':
          x.mergedAt = Date.now();
          x.state = 'done';
          message = 'Accepted. The work is merged; end your turn.';
          break;
        default:
          x.step = nextStep(x.step);
          x.next = true;
      }
    });

    if (input.step === 'verify' && input.verdict === 'disagree') {
      await this.logMistake(w, 'verify', `Verify disagreed: ${input.summary}`);
      message += this.blame(
        w,
        ['build', 'prove'],
        `Verify disagreed: ${input.summary}`,
      );
    } else if (w.tries && !activity.written.size)
      message += ` Before you do: it took ${w.tries + 1} tries (last refused: ${w.lastCorrection}). ${
        uses.length
          ? `If ${uses.map(u => u.name).join(' or ')} led you wrong or missed this, fix it with the skill tool.`
          : 'If this will come up again, create a skill for it with the skill tool.'
      }`;
    if (input.step === 'merge' && updated) this.watch(updated, config);
    this.files.delete(w.id);

    return {ok: true, message: note ? `${note}\n\n${message}` : message};
  }

  private proven(
    checks: FactoryCheck[],
    input: FactoryStepInput,
  ): FactoryCheck[] {
    const given = input.checks ?? [];

    return checks.map((c, i) => {
      const match =
        given.find(g => g.text.trim() === c.text.trim()) ??
        (given.length === checks.length ? given[i] : undefined);

      return match?.proof ? {text: c.text, proof: match.proof} : c;
    });
  }

  /** Why a step's proof doesn't hold, or null when it does. */
  private async check(
    w: StoredWork,
    input: FactoryStepInput,
    dir: string,
    tree: string,
  ): Promise<string | null> {
    const missing = (paths: string[]): string | null => {
      for (const p of paths) {
        const full = inside(dir, p);
        if (!full)
          return `${p} is outside the work folder, ${this.folderRel(w)}/.`;
        const s = statSync(full, {throwIfNoEntry: false});
        if (!s?.isFile()) return `${p} isn't in ${this.folderRel(w)}/.`;
        if (s.size === 0) return `${p} is empty.`;
      }

      return null;
    };

    const proof = input.proof ?? [];
    const files = (paths: string[]) =>
      paths.map(path => ({path, text: readText(join(dir, path))}));

    switch (input.step) {
      case 'spec':
        if (!readText(join(dir, 'spec.md')).trim())
          return `Write the spec in ${this.folderRel(w)}/spec.md first.`;
        if (!input.checks?.length)
          return 'Give the "Done when" checks; there has to be at least one.';

        return this.checkPlan(w, input);

      case 'repro': {
        if (!proof.length)
          return 'Give the proof files that show the problem, e.g. proof/red.log.';
        const gone = missing(proof);
        if (gone) return gone;

        return reproProblem(files(proof));
      }

      case 'build': {
        const changed = await this.changedOutsideFactory(tree, w.base);

        return changed.length
          ? null
          : 'Nothing changed on the branch outside .factory/. Make the change first.';
      }

      case 'prove': {
        if (!w.checks.length) return 'The spec has no checks to prove.';
        const checks = this.proven(w.checks, input);
        const unproven = checks.filter(c => !c.proof);
        if (unproven.length)
          return `These checks have no proof: ${unproven.map(c => `"${c.text}"`).join(', ')}.`;

        const paths = checks.flatMap(c => (c.proof ? [c.proof] : []));

        return (
          missing(paths) ??
          proveProblem({
            summary: readText(join(dir, 'proof', 'summary.md')) || null,
            changed: await this.changedOutsideFactory(tree, w.base),
            checkProof: files(paths),
          })
        );
      }

      case 'review':

      case 'verify': {
        const report =
          this.checkReport(w, input) ??
          missing(proof) ??
          files(proof)
            .map(f =>
              (input.step === 'review' ? reviewProblem : verifyProblem)(f.text),
            )
            .find(Boolean);

        return report ?? null;
      }

      case 'pr': {
        if (!input.pr) return 'Give the pull request link.';
        const dirty = await localRepos.changedFiles(tree).catch(() => []);
        if (dirty.length)
          return `Commit everything before the PR; these aren't: ${dirty.slice(0, 10).join(', ')}.`;

        return this.checkPr(w, input.pr, dir, tree);
      }

      case 'merge':
        return input.merged ? null : 'Merge it first, then say merged: true.';
    }
  }

  /** What the PR has to be before it is opened: proof committed, scoped to this work, screenshots in its description. */
  private async checkPr(
    w: StoredWork,
    pr: string,
    dir: string,
    tree: string,
  ): Promise<string | null> {
    const folder = this.folderRel(w);
    const summary = readText(join(dir, 'proof', 'summary.md'));
    if (!summary.trim()) return `${folder}/proof/summary.md is missing.`;

    const ignored = (
      await localRepos
        .git(tree, [
          'ls-files',
          '--others',
          '--ignored',
          '--exclude-standard',
          '--',
          folder,
        ])
        .catch(() => '')
    )
      .split('\n')
      .filter(Boolean);

    if (ignored.length)
      return `Git ignores these proof files, so the PR would link to nothing: ${ignored.slice(0, 5).join(', ')}. Save them as .txt, or add them with git add -f.`;

    const stray = await this.strayFiles(w, tree);
    if (stray.length)
      return `The branch carries ${stray.length} files that aren't this work's, e.g. ${stray.slice(0, 5).join(', ')}. It started from commits that aren't on the remote: rebase the work onto origin's default branch.`;

    const body = await prBody(pr, tree);

    return body === null ? null : prBodyProblem(body, summary);
  }

  /** Files the branch changes against the remote's default branch that Build didn't touch: it started from someone else's work. */
  private async strayFiles(w: StoredWork, tree: string): Promise<string[]> {
    const def = await localRepos.defaultBranch(tree);
    if (!def || !w.base) return [];
    const names = async (args: string[]) =>
      (await localRepos.git(tree, args).catch(() => ''))
        .split('\n')
        .map(l => l.trim())
        .filter(l => l && !l.startsWith('.factory/'));

    const remote = `origin/${def}`;
    if (!(await localRepos.remoteBranchExists(tree, remote))) return [];
    const own = new Set(await names(['diff', '--name-only', w.base, 'HEAD']));

    return (await names(['diff', '--name-only', `${remote}...HEAD`])).filter(
      f => !own.has(f),
    );
  }

  /** Spec's plan names only skills that exist; ones that don't yet go under write, for their step to create. */
  private async checkPlan(
    w: StoredWork,
    input: FactoryStepInput,
  ): Promise<string | null> {
    if (!input.plan)
      return 'Give plan: for each later step, the skills it will load (empty when none fits) and the ones missing that it must write.';
    const known = new Set((await this.skillsFor(w.projectId)).map(s => s.name));
    const unknown = [
      ...new Set(input.plan.flatMap(p => p.skills).filter(n => !known.has(n))),
    ];

    return unknown.length
      ? `There are no skills named ${unknown.join(', ')}. Plan only skills from the list; put the ones that don't exist yet under write.`
      : null;
  }

  /** Review and Verify: a fresh subagent ran in this step, and its report is the proof. */
  private checkReport(w: StoredWork, input: FactoryStepInput): string | null {
    const ran =
      !!w.threadId &&
      this.ctx.threads
        .peekEvents(w.threadId)
        .slice(w.stepFrom)
        .some(
          e =>
            e.type === 'agent.started' &&
            (input.step !== 'verify' || e.agent === 'runner'),
        );

    if (!ran)
      return input.step === 'verify'
        ? 'Verify needs a fresh runner subagent: start one with spawn_agent (agent: "runner") in this step. It can run commands and the app; explore is read-only and can only inspect.'
        : `${stepLabel(input.step)} needs a fresh subagent: start one with spawn_agent in this step, given only the spec, the diff and the proof.`;
    if (!input.proof?.length)
      return `Give the subagent's report as proof, e.g. proof/${input.step}.md.`;
    if (input.step === 'verify' && !input.verdict)
      return 'Say whether Verify agreed: verdict agree or disagree.';

    return null;
  }

  /** Files the branch changed since it started, outside `.factory/`, committed or not. */
  private async changedOutsideFactory(
    tree: string,
    base: string | null,
  ): Promise<string[]> {
    const lines = async (args: string[]) =>
      (await localRepos.git(tree, args).catch(() => ''))
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);

    const files = [
      ...(base ? await lines(['diff', '--name-only', base]) : []),
      ...(await lines(['ls-files', '--others', '--exclude-standard'])),
      ...(await lines(['diff', '--name-only'])),
    ];

    return [...new Set(files)].filter(f => !f.startsWith('.factory/'));
  }

  /** Appends the step to the work's `log.md` and commits it, so the branch says what led where. */
  private writeLog(
    w: StoredWork,
    tree: string,
    r: FactoryStepRecord,
  ): Promise<void> {
    const skills = r.skills ?? [];
    const n = FACTORY_STEP_KEYS.indexOf(r.step) + 1;
    const lines = [
      `## ${n}. ${stepLabel(r.step)} · ${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')}${r.model ? ` · ${r.model}` : ''}`,
      '',
      r.summary,
      ...(skills.length
        ? [
            '',
            `Skills: ${skills.map(s => `${s.name}${s.version ? ` v${s.version}` : ''}${s.from ? ` (borrowed from ${stepLabel(s.from)})` : ''}${s.changed ? ', fixed in this step' : ''}`).join('; ')}`,
          ]
        : []),
      ...(r.tries ? ['', `Accepted after ${r.tries} refusals.`] : []),
      ...(r.proof.length
        ? ['', `Proof: ${r.proof.map(p => `[\`${p}\`](${p})`).join(', ')}`]
        : []),
      '',
    ];

    return this.appendAndCommit(
      w,
      tree,
      'log.md',
      `# Log\n\nWhat each step did, written by the host when it accepted the step's proof.\n\n`,
      lines.join('\n'),
      `factory(${w.slug}): ${r.step}`,
    );
  }

  /**
   * Sends a questioner to read a step and keeps a record of it on the work, so the Factory page shows it reading, what
   * it came back with, and why it failed when it did. A failure is returned, not thrown: it never stops the work.
   */
  private async dispatch<T>(
    w: StoredWork,
    step: FactoryStep,
    kind: FactoryQuestionerRun['kind'],
    run: (progress: QuestionerProgress) => Promise<T>,
    done: (value: T) => Pick<FactoryQuestionerRun, 'outcome' | 'count'>,
  ): Promise<
    {value: T; model: string | null} | {error: string; model: string | null}
  > {
    const at = Date.now();
    const key = `${w.id}:${at}`;
    const model =
      questionersOf(this.ctx).modelConfig(w.projectId)?.name ?? null;

    this.reading.add(key);
    this.update(w.id, x => {
      x.questionerRuns = [
        ...(x.questionerRuns ?? []),
        {step, kind, model, at, endedAt: null, outcome: 'reading'},
      ];
    });

    const finish = (patch: Partial<FactoryQuestionerRun>) => {
      this.reading.delete(key);
      this.update(w.id, x => {
        const r = x.questionerRuns?.find(r => r.at === at && r.kind === kind);
        if (r) Object.assign(r, {endedAt: Date.now(), ...patch});
      });
    };

    // What its research looked at, as it goes, so the page shows it working rather than just "reading".
    const progress: QuestionerProgress = patch =>
      this.update(w.id, x => {
        const r = x.questionerRuns?.find(r => r.at === at && r.kind === kind);
        if (r) Object.assign(r, patch);
      });

    try {
      const value = await run(progress);
      finish(done(value));

      return {value, model};
    } catch (err) {
      const error = errorText(err);
      console.warn(`[factory] the ${step} questioner failed:`, err);
      finish({outcome: 'failed', error});

      return {error, model};
    }
  }

  /**
   * The questioner's turn at a step, as an exchange. The first time a step passes its checks the questioner reads it
   * and asks; the step is held (not refused) while questions are open. Each time the agent answers, the host checks
   * whether the work really changed, and the questioner reads the answers and is satisfied or follows up, up to
   * MAX_EXCHANGES times. The agent decides: it can move on at any point with `proceed` and its reason, and what it moved
   * on over is kept for when the work later goes wrong. Returns what to tell the agent while held, or a note on what
   * the questioner did when the step goes on. Every time it is sent is recorded on the work (see `dispatch`).
   */
  private async question(
    w: StoredWork,
    input: FactoryStepInput,
    dir: string,
    tree: string,
  ): Promise<QuestionOutcome> {
    const none = {held: null, note: null};
    if (!isQuestioned(w.step)) return none;
    if (this.settingsOf(w.projectId).questions === false) return none;
    const step = w.step;
    const label = stepLabel(step);
    const questioners = questionersOf(this.ctx);

    if (w.questioning !== step) {
      const sent = await this.dispatch(
        w,
        step,
        'ask',
        progress =>
          questioners.ask(w, step, input.summary, tree, dir, progress),
        asked => ({
          outcome: asked.length ? 'asked' : 'clear',
          count: asked.length,
        }),
      );

      const by = sent.model ? ` (${sent.model})` : '';

      if ('error' in sent)
        return {
          held: null,
          note: `The questioner${by} couldn't read ${label}, so ${label} goes on without it: ${sent.error}. The user sees this on the Factory page.`,
        };

      const asked = sent.value;

      if (!asked.length)
        return {
          held: null,
          note: `A questioner${by} read ${label} and had nothing to ask.`,
        };

      const print = await questioners.fingerprint(w, tree, dir);

      this.update(w.id, x => {
        x.questioning = step;
        x.questionPrint = print;
        x.exchanges = 0;
        x.questions = [
          ...(x.questions ?? []),
          ...asked.map(q => ({...q, status: 'open' as const, turns: []})),
        ];
      });

      return {
        held: `A questioner${by} read ${label} and asks:\n${asked.map(q => `- ${q.id}${q.must ? ' (must answer)' : ''}: ${q.text}\n  Why it matters: ${q.why}`).join('\n')}\n\nLook into each. Fix what is wrong and update the proof, then call factory_step again with answers: for each its id, your answer, and changed: true when it made you change something (the host checks). The questioner reads your answers and may follow up; you decide when to move on, with proceed and your reason. This is not a refusal.`,
        note: null,
      };
    }

    const isOpen = (q: FactoryQuestion) =>
      q.step === step && (q.status ?? 'open') === 'open';

    const open = (w.questions ?? []).filter(isOpen);
    const given = new Map((input.answers ?? []).map(a => [a.id, a]));

    // A must-answer question needs an answer at least once, even to move on over it.
    const missing = open.filter(
      q => q.must && !q.answer?.trim() && !given.get(q.id)?.answer.trim(),
    );

    if (missing.length)
      return {
        held: `Answer these before ${label} is accepted, in factory_step's answers (id, answer, changed), even to move on over them:\n${missing.map(q => `- ${q.id}: ${q.text}`).join('\n')}`,
        note: null,
      };

    // What really changed since the questions were last put, so `changed` is the host's finding, not the agent's word.
    const print = await questioners.fingerprint(w, tree, dir);
    const moved = print !== w.questionPrint;
    const now = Date.now();

    let questions = (w.questions ?? []).map(q => {
      const a = isOpen(q) ? given.get(q.id) : undefined;
      if (!a) return q;
      const claimed = !!a.changed;

      return {
        ...q,
        answer: a.answer.trim() || 'not answered',
        claimedChanged: q.claimedChanged || claimed,
        changed: q.changed || (claimed && moved),
        turns: [
          ...(q.turns ?? []),
          {from: 'agent' as const, text: a.answer.trim(), at: now},
        ],
      };
    });

    const exchanges = (w.exchanges ?? 0) + (given.size ? 1 : 0);
    let message: string | null = null;
    let note: string | null = null;

    if (input.proceed) {
      // The agent's call: whatever is still open is overruled, with its reason.
      questions = questions.map(q =>
        isOpen(q)
          ? {...q, status: 'overruled' as const, overruledWhy: input.proceed}
          : q,
      );
    } else if (!given.size || exchanges > MAX_EXCHANGES) {
      message = `The questioner has had its say on ${stepLabel(step)}. Still open:\n${open.map(q => `- ${q.id}: ${q.text}${q.turns?.length ? `\n  Last: ${q.turns.at(-1)!.text}` : ''}`).join('\n')}\n\nYou decide: answer them, or call factory_step with proceed and your reason to move on.`;
    } else {
      const answered = questions.filter(q => isOpen(q) && given.has(q.id));

      const sent = await this.dispatch(
        w,
        step,
        'reply',
        () => questioners.reply(w, step, answered, input.summary, tree, dir),
        verdicts => {
          const followUps = [...verdicts.values()].filter(Boolean).length;

          return followUps
            ? {outcome: 'followed-up', count: followUps}
            : {outcome: 'satisfied'};
        },
      );

      const by = sent.model ? ` (${sent.model})` : '';

      // One that can't read the answers takes them as given: a broken questioner never holds the work.
      const verdicts =
        'error' in sent
          ? new Map<string, string | null>(answered.map(q => [q.id, null]))
          : sent.value;

      note =
        'error' in sent
          ? `The questioner${by} couldn't read your answers, so they stand as given: ${sent.error}. The user sees this on the Factory page.`
          : `The questioner${by} is satisfied with your answers.`;

      questions = questions.map(q => {
        if (!isOpen(q) || !verdicts.has(q.id)) return q;
        const followUp = verdicts.get(q.id);
        if (!followUp) return {...q, status: 'closed' as const};

        return {
          ...q,
          turns: [
            ...(q.turns ?? []),
            {from: 'questioner' as const, text: followUp, at: Date.now()},
          ],
        };
      });

      const still = questions.filter(isOpen);

      if (still.length) {
        const last = exchanges >= MAX_EXCHANGES;
        message = `The questioner read your answers${still.length < open.length ? ` and is satisfied with ${open.length - still.length}` : ''}. ${last ? 'That was its last word; it asks no more. ' : ''}Still open:\n${still.map(q => `- ${q.id}: ${q.turns?.at(-1)?.from === 'questioner' ? q.turns.at(-1)!.text : q.text}`).join('\n')}\n\nYou decide: answer again (fix first if it's right), or call factory_step with proceed and your reason to move on.`;
      }
    }

    const released = message === null;

    this.update(w.id, x => {
      x.questions = questions;
      x.exchanges = exchanges;
      x.questionPrint = print;
      if (released) x.questioning = null;
    });

    if (!released) return {held: message, note: null};

    const settled = questions.filter(
      q => q.step === step && open.some(o => o.id === q.id),
    );

    questioners.answered(settled);

    const changed = settled.filter(q => q.changed);
    const overruled = settled.filter(q => q.status === 'overruled');

    if (changed.length)
      await this.logLesson(
        w,
        `${stepLabel(step)}: questions changed the work: ${changed.map(q => q.text).join(' | ')}`,
      );

    if (overruled.length)
      await this.logLesson(
        w,
        `${stepLabel(step)}: moved on over ${overruled.length} open ${overruled.length === 1 ? 'question' : 'questions'} (${overruled.map(q => q.text).join(' | ')}) because: ${input.proceed}`,
      );

    return {held: null, note};
  }

  /**
   * The breaker's turn at proven work, once Prove passed the host's checks and its questioner. It attacks the change in
   * the worktree; when it breaks it, Prove isn't accepted and the work goes back to Build with what broke, until it has
   * broken it MAX_BREAKS times, when the work stops for the user. A breaker that can't run never stops the work: it goes
   * on to Review, and the run shows why on the Factory page. `sent` is what to tell the agent when it went back.
   */
  private async attack(
    w: StoredWork,
    dir: string,
    tree: string,
  ): Promise<{sent: string | null; note: string | null}> {
    if (this.settingsOf(w.projectId).breaker === false)
      return {sent: null, note: null};

    const round = (w.breakerRuns?.length ?? 0) + 1;
    const at = Date.now();
    const key = `${w.id}:break:${at}`;
    const model =
      questionersOf(this.ctx).modelConfig(w.projectId)?.name ?? null;

    const by = model ? ` (${model})` : '';

    const patch = (p: Partial<FactoryBreakerRun>) =>
      this.update(w.id, x => {
        const r = x.breakerRuns?.find(r => r.at === at);
        if (r) Object.assign(r, p);
      });

    this.reading.add(key);
    this.update(w.id, x => {
      x.breakerRuns = [
        ...(x.breakerRuns ?? []),
        {round, model, at, endedAt: null, outcome: 'attacking'},
      ];
    });

    let result;

    try {
      result = await breakerOf(this.ctx).attack(
        w,
        round,
        tree,
        dir,
        this.folderRel(w),
        patch,
      );
    } catch (err) {
      const error = errorText(err);
      console.warn('[factory] the breaker failed:', err);
      this.reading.delete(key);
      patch({endedAt: Date.now(), outcome: 'failed', error});
      this.files.delete(w.id);

      return {
        sent: null,
        note: `The breaker${by} couldn't attack the work, so it goes on without it: ${error}. The user sees this on the Factory page.`,
      };
    }

    this.reading.delete(key);
    const {breaks, survived, report, restored} = result;

    patch({
      endedAt: Date.now(),
      outcome: breaks.length ? 'broke' : 'held',
      breaks,
      survived,
      report,
      ...(restored.length && {restored}),
    });

    this.files.delete(w.id);

    const put = restored.length
      ? ` It changed ${restored.length} file${restored.length === 1 ? '' : 's'} outside its folder; the host put ${restored.length === 1 ? 'it' : 'them'} back.`
      : '';

    if (!breaks.length)
      return {
        sent: null,
        note: `The breaker${by} attacked the work and couldn't break it (${survived.length} attack${survived.length === 1 ? '' : 's'} held; ${report}).${put}`,
      };

    const listed = breaks
      .map(
        b =>
          `- ${b.title}\n  Repro: ${b.repro}\n  Expected: ${b.expected}\n  Actual: ${b.actual}${b.evidence ? `\n  Evidence: ${b.evidence}` : ''}`,
      )
      .join('\n');

    const what = `The breaker${by} broke the work in round ${round}:\n${listed}\n\nIts report: ${report}.`;
    const broken =
      (w.breakerRuns ?? []).filter(r => r.breaks?.length).length + 1;

    await this.logMistake(
      w,
      'prove',
      `The breaker broke it: ${breaks.map(b => b.title).join(' | ')}`,
    );

    void questionersOf(this.ctx).learn(
      w,
      `Proven work broke under the breaker: ${breaks.map(b => `${b.title} (${b.actual})`).join(' | ')}`,
    );

    if (broken >= MAX_BREAKS) {
      this.update(w.id, x => {
        x.state = 'needs-you';
        x.askKind = 'stopped';
        x.ask = `The breaker broke it ${broken} times, the limit. Last: ${breaks.map(b => b.title).join('; ')}`;
        x.refused = what;
      });

      return {
        sent: `${what}${put}\n\nThat was break ${broken}, the limit. The work now waits for the user; end your turn.`,
        note: null,
      };
    }

    this.update(w.id, x => {
      x.step = 'build';
      x.next = true;
      x.refused = `${what}\n\nFix each, add a test or proof that the repro now passes, then go through Prove again: the breaker checks these first next time.`;
    });

    const blamed = this.blame(w, ['build', 'prove'], what.slice(0, 500));

    return {
      sent: `${what}${put}\n\nProve isn't accepted: the work goes back to Build in a turn of its own. Log what went wrong in mistakes.md, then end your turn.${blamed}`,
      note: null,
    };
  }

  /** Appends to the work's lessons.md. */
  private logLesson(w: StoredWork, what: string): Promise<void> {
    const tree = this.treeDir(w);
    if (!tree) return Promise.resolve();

    return this.appendAndCommit(
      w,
      tree,
      'lessons.md',
      '# Lessons\n\n',
      `- ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${what}\n`,
      `factory(${w.slug}): lesson from a question`,
    );
  }

  private async logMistake(
    w: StoredWork,
    step: FactoryStep,
    what: string,
  ): Promise<void> {
    const tree = this.treeDir(w);
    if (!tree) return;
    await this.appendAndCommit(
      w,
      tree,
      'mistakes.md',
      '# Mistakes\n\n',
      `- ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${stepLabel(step)}: ${what}\n`,
      `factory(${w.slug}): mistake in ${step}`,
    );
  }

  private appendAndCommit(
    w: StoredWork,
    tree: string,
    name: string,
    header: string,
    text: string,
    message: string,
  ): Promise<void> {
    const rel = `${this.folderRel(w)}/${name}`;
    const file = join(tree, rel);
    mkdirSync(join(file, '..'), {recursive: true});
    if (!existsSync(file)) writeFileSync(file, header);
    appendFileSync(file, `${text}\n`);

    // Only this file: whatever else the agent has staged stays as it is.
    return localRepos
      .git(tree, ['add', '--', rel])
      .then(() =>
        localRepos.git(tree, [
          'commit',
          '--no-verify',
          '-m',
          message,
          '--',
          rel,
        ]),
      )
      .then(() => undefined)
      .catch(err =>
        console.warn(
          `[factory] couldn't commit ${rel}:`,
          err instanceof Error ? err.message : err,
        ),
      );
  }

  /** After a merge: an automation looks for regressions every hour until the window ends; without one, it's done. */
  private watch(w: StoredWork, config: FactorySettings): void {
    if (!config.watchHours) {
      // No window to wait out: it is as clean as it will be shown to be.
      responsibilitiesOf(this.ctx).outcome(w.id, 'clean');

      return;
    }

    const mergedAt = w.mergedAt ?? Date.now();
    const until = mergedAt + config.watchHours * 3_600_000;

    try {
      const automation = this.ctx.automations.save(null, {
        name: `Watch: ${w.title}`,
        prompt: watchPrompt({title: w.title, pr: w.pr, mergedAt, until}),
        projectId: w.projectId,
        modelId: config.modelId,
        policy: 'read-only',
        mcpServers: null,
        schedule: {kind: 'hourly', minute: new Date(mergedAt).getMinutes()},
        enabled: true,
        notify: true,
      });

      this.update(w.id, x => {
        x.state = 'watching';
        x.watchUntil = until;
        x.watchAutomationId = automation.id;
      });
    } catch (err) {
      console.warn('[factory] could not start the watch:', err);
    }
  }

  /** Ends watches whose window is over. */
  tick(now = Date.now()): void {
    for (const w of this.read().work) {
      if (w.state !== 'watching' || !w.watchUntil || w.watchUntil > now)
        continue;
      if (w.watchAutomationId) this.ctx.automations.delete(w.watchAutomationId);
      this.update(w.id, x => {
        x.state = 'done';
        x.watchAutomationId = null;
      });

      // The window passed with no regression and no send-back: a clean merge, a step up the ladder.
      if (!w.regressed && !w.sentBack)
        responsibilitiesOf(this.ctx).outcome(w.id, 'clean');
    }

    responsibilitiesOf(this.ctx).tick(now);
  }

  /** `factory_hand_off`: an automation's run hands Factory a goal. A watch's run links it to the work it watches. */
  async handOff(
    threadId: string,
    goal: string,
    revert = false,
  ): Promise<FactoryWork> {
    const meta = this.ctx.store.thread(threadId);
    if (!meta) throw new Error('Thread not found.');
    const watched = meta.automationId
      ? this.read().work.find(w => w.watchAutomationId === meta.automationId)
      : undefined;

    const started = await this.start(
      {
        projectId: meta.projectId,
        goal:
          revert && watched
            ? `Revert "${watched.title}"${watched.pr ? ` (${watched.pr})` : ''} first; the fix is separate work.\n\n${goal}`
            : goal,
      },
      {
        threadId,
        automationId: meta.automationId ?? null,
        workId: watched?.id ?? null,
        // It carries on the responsibility of the work it follows up on, so its budget and ladder still apply.
        responsibilityId: watched?.source?.responsibilityId ?? null,
        ...(revert && watched && {revert: true}),
      },
    );

    // Whatever the watch found, the change it watched did not pass clean.
    if (watched) {
      this.regressed(watched.id);
      responsibilitiesOf(this.ctx).outcome(
        watched.id,
        'regression',
        `A regression after the merge: ${goal}`,
      );

      void questionersOf(this.ctx).learn(
        watched,
        `A regression after the merge: ${goal}`,
      );
    }

    return started;
  }

  /** What a thread gets from Factory: its step's context and `factory_step` for Factory work, hand-off for runs. */
  tools(threadId: string): ExtraTools | undefined {
    const meta = this.ctx.store.thread(threadId);
    if (!meta) return undefined;

    if (meta.factoryWorkId)
      return {
        tools: {
          factory_step: toolFromDef({
            description:
              "Finish the Factory step you are on. The host checks its proof (the files, the branch, the subagent's run) and records it in log.md; when it refuses, it says why, so fix that and call again. When it accepts, end your turn.",
            schema: FactoryStepInput,
            run: async input => {
              const r = await this.finishStep(threadId, input);

              return r.ok
                ? ok(r.message, `${stepLabel(input.step)} accepted`)
                : fail(r.message);
            },
          }),
        },
        sections: [
          {
            slot: 'factory',
            title: 'Factory',
            body: FACTORY_SECTION,
            refreshContext: async () => this.context(threadId),
          },
        ],
      };

    const config = this.config(meta.projectId);
    if (!meta.automationId || !config?.enabled) return undefined;

    return {
      tools: {
        factory_hand_off: toolFromDef({
          description:
            "Hand Factory a goal for this project: it works it end to end in its own worktree, with proof, and asks the user before merging. Use it for a regression, an error or a chore this run found that needs a change in the code. Check Factory's work first: don't hand off what it already has.",
          schema: FactoryHandOffInput,
          run: async input => {
            try {
              const w = await this.handOff(threadId, input.goal, input.revert);

              return ok(
                `Factory took it as "${w.title}" on branch ${w.branch}.`,
                'Handed to Factory',
              );
            } catch (err) {
              return fail(err instanceof Error ? err.message : String(err));
            }
          },
        }),
      },
    };
  }

  /** What a Factory thread is told at each turn: its goal, its step's rules and skills, its checks and Factory's memory. */
  async context(threadId: string): Promise<string> {
    const w = this.byThread(threadId);
    if (!w) return '';
    const tree = this.treeDir(w);
    const base = tree ? join(tree, '.factory') : null;
    const root = await this.root(w.projectId).catch(() => null);

    return factoryRunContext({
      title: w.title,
      goal: w.goal,
      branch: w.branch,
      folder: this.folderRel(w),
      step: w.step,
      merge: this.config(w.projectId)?.merge ?? 'ask',
      rules: base ? rulesOf(base, w.step) : [],
      skills: await this.skillsFor(w.projectId),
      learning: !!this.ctx.learnedFor(w.projectId),
      plan: w.plan,
      checks: w.checks,
      history: w.history,
      refused: w.refused,
      memory: root ? this.memoryOf(join(root, '.factory')) : '',
    });
  }

  /** Whether a Factory thread's work waits on the user or went wrong; between steps it is only working. */
  needsUser(threadId: string): boolean {
    const w = this.byThread(threadId);
    if (!w) return true;
    const state = this.present(w).state;

    return state === 'needs-you' || state === 'failed';
  }

  /** Whether the thread is Factory work: it keeps Factory's memory, not n8n Loop's. */
  isFactoryThread(threadId: string): boolean {
    return !!this.ctx.store.thread(threadId)?.factoryWorkId;
  }

  /** Stops the work and removes it with its thread, its watch, its worktree and (once merged) its branch. */
  async remove(id: string): Promise<void> {
    const {ctx} = this;
    const {store} = ctx;
    const w = this.read().work.find(x => x.id === id);
    if (!w) return;

    if (w.threadId && store.thread(w.threadId)) {
      const wasActive = store.activeThreadId === w.threadId;
      ctx.threads.discard(w.threadId);
      ctx.queue.clear(w.threadId);
      store.deleteThread(w.threadId);
      if (wasActive) ctx.activate(w.projectId, null, null);
    }

    if (w.watchAutomationId) ctx.automations.delete(w.watchAutomationId);

    const tree = w.worktreeId
      ? store.project(w.projectId)?.worktrees?.find(x => x.id === w.worktreeId)
      : undefined;

    if (tree && !moving.has(w.projectId)) {
      moving.add(w.projectId);

      try {
        await wt.removeWorktrees(tree.repos, {
          deleteBranch: true,
          force: true,
        });

        ctx.places?.closePlace({projectId: w.projectId, worktreeId: tree.id});
        store.removeWorktree(w.projectId, tree.id);
      } catch (err) {
        console.warn('[factory] could not remove the worktree:', err);
      } finally {
        moving.delete(w.projectId);
      }
    }

    const data = this.read();
    data.work = data.work.filter(x => x.id !== id);
    this.write(data);
    this.files.delete(id);
    ctx.broadcastWorkspace();
  }

  file(id: string, path: string): FactoryFileContent {
    const w = this.read().work.find(x => x.id === id);
    const dir = w && this.workDir(w);
    if (!dir) throw new Error('That work has no folder yet.');
    const full = inside(dir, path);
    if (!full) throw new Error('That file is outside the work.');
    if (!existsSync(full)) throw new Error(`${path} isn't there.`);

    if (IMAGE.has(extname(full).toLowerCase()))
      return {path, text: null, image: this.ctx.env.images.dataUrl(full)};

    const text = readFileSync(full, 'utf8');

    return {
      path,
      text: text.length > 200_000 ? `${text.slice(0, 200_000)}\n…` : text,
      image: null,
    };
  }
}

const factories = new WeakMap<AppContext, Factory>();

export function factoryOf(ctx: AppContext): Factory {
  let f = factories.get(ctx);

  if (!f) {
    f = new Factory(ctx);
    factories.set(ctx, f);
  }

  return f;
}
