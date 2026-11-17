import {z} from 'zod';

import {MAX_ATTACHMENTS} from '../index.ts';
import {AttachmentInput} from './inputs.ts';

/**
 * Factory: hand a project a goal and it does the whole job in its own worktree, step by step, keeping its spec, log,
 * mistakes and proof as files committed under `.factory/` in the repository. Turned on per project.
 */

/** The steps every piece of work goes through, in order. Each has its own folder of rules and skills in `.factory/steps/`. */
export const FACTORY_STEPS = [
  {
    key: 'spec',
    label: 'Spec',
    does: 'Turns the goal into checks that say when it is done.',
  },
  {
    key: 'repro',
    label: 'Repro',
    does: 'Shows the problem with a failing test or a recording before anything changes.',
  },
  {
    key: 'build',
    label: 'Build',
    does: 'Makes the smallest change that turns the failing checks green.',
  },
  {
    key: 'prove',
    label: 'Prove',
    does: 'Proves each check as close to a customer as it can: app, packaged build, real data.',
  },
  {
    key: 'review',
    label: 'Review',
    does: 'A fresh agent tries to break the change and reads it for slop.',
  },
  {
    key: 'verify',
    label: 'Verify',
    does: 'Another agent checks every proof from a clean start and agrees or not.',
  },
  {
    key: 'pr',
    label: 'PR',
    does: 'Opens a pull request with the proof attached.',
  },
  {
    key: 'merge',
    label: 'Merge',
    does: 'Merges when you say so, or on its own if the project allows it.',
  },
] as const;

export type FactoryStep = (typeof FACTORY_STEPS)[number]['key'];

export const FACTORY_STEP_KEYS = FACTORY_STEPS.map(s => s.key) as [
  FactoryStep,
  ...FactoryStep[],
];

export const FactoryMergeRule = z.enum(['ask', 'auto']);
export type FactoryMergeRule = z.infer<typeof FactoryMergeRule>;

const StepKey = z.enum(
  FACTORY_STEPS.map(s => s.key) as [FactoryStep, ...FactoryStep[]],
);

/** What one step runs with, in place of Factory's: its model and the MCP servers it may use. */
export const FactoryStepSettings = z.object({
  step: StepKey,
  /** Null for Factory's model. */
  modelId: z.string().max(200).nullable(),
  /** The MCP servers it gets, by name; null for every enabled one. */
  mcpServers: z.array(z.string().min(1).max(200)).max(100).nullable(),
});
export type FactoryStepSettings = z.infer<typeof FactoryStepSettings>;

/** A project's Factory settings. */
export const FactorySettingsInput = z.object({
  enabled: z.boolean(),
  /** Ask before merging (the default), or merge once every check is proven and verified. */
  merge: FactoryMergeRule,
  /** The model Factory's threads run on; null for the app's default. */
  modelId: z.string().max(200).nullable(),
  /** How long an automation watches merged work for regressions, in hours; 0 to not watch. */
  watchHours: z.number().int().min(0).max(168).optional(),
  /** Steps that run on another model or with fewer MCP servers. */
  steps: z.array(FactoryStepSettings).max(FACTORY_STEPS.length).optional(),
});
export type FactorySettingsInput = z.infer<typeof FactorySettingsInput>;

export interface FactorySettings extends FactorySettingsInput {
  projectId: string;
  watchHours: number;
  steps: FactoryStepSettings[];
}

/** How long Factory watches merged work unless the project says otherwise. */
export const DEFAULT_WATCH_HOURS = 24;

export const FactoryWorkInput = z.object({
  projectId: z.string().min(1).max(200),
  /** What the user wants done, in their words. */
  goal: z.string().trim().min(1).max(20_000),
  /** Files (e.g. screenshots) to show the agent along with the goal. */
  attachments: z.array(AttachmentInput).max(MAX_ATTACHMENTS).optional(),
});
export type FactoryWorkInput = z.infer<typeof FactoryWorkInput>;

/** The user's answer to what work asks from the Factory page: approve it, or send it back with a note. */
export const FactoryAnswer = z.object({
  approve: z.boolean(),
  note: z.string().trim().max(20_000).optional(),
});
export type FactoryAnswer = z.infer<typeof FactoryAnswer>;

/** Where a piece of work stands. The host keeps it: only `factory_step` moves work on, after checking its proof. */
export type FactoryWorkState =
  | 'running'
  | 'needs-you'
  | 'watching'
  | 'done'
  | 'failed';

/**
 * What the user is asked: approve the spec, approve the merge, answer a question in the thread, or look at work that
 * stopped short of finishing its step.
 */
export type FactoryAskKind = 'spec' | 'merge' | 'question' | 'stopped';

/** One finished step, as the host recorded it after checking its proof. Also appended to the work's `log.md`. */
export interface FactoryStepRecord {
  step: FactoryStep;
  at: number;
  /** The model the step ran on, by name. */
  model: string | null;
  summary: string;
  /** Proof files it made, relative to the work's folder. */
  proof: string[];
  /** The skills it loaded, as the host saw them; `from` names the step that owns one it borrowed. */
  skills?: FactorySkillUse[];
  /** Times the host refused it, or it was sent back, before it was accepted. */
  tries?: number;
}

export interface FactorySkillUse {
  name: string;
  /** Its version when loaded; 0 for one n8n Loop doesn't keep (the repository's or the app's). */
  version: number;
  from?: FactoryStep;
  /** The step changed or noted on it. */
  changed?: boolean;
}

/** Which skills Spec planned for a later step, and the ones it found missing, to write there. */
export interface FactoryPlanStep {
  step: FactoryStep;
  skills: string[];
  write: string[];
}

/** Where a piece of work came from: the user, or a thread (an automation's run, or a watch) handing it over. */
export interface FactorySource {
  threadId: string | null;
  automationId: string | null;
  /** The work it follows up on, e.g. a regression a watch found. */
  workId: string | null;
}

/** One check from the spec, and the proof file that shows it holds, once there is one. */
export interface FactoryCheck {
  text: string;
  proof?: string;
}

/** A file the agent wrote under the work's `.factory/work/<slug>/` folder. */
export interface FactoryFile {
  /** Relative to the work's folder, e.g. `proof/red.log`. */
  path: string;
  size: number;
}

export interface FactoryWork {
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
  state: FactoryWorkState;
  /** The step it is on, or last finished. */
  step: FactoryStep;
  /** What it asks of the user, while it waits. */
  ask: string | null;
  askKind: FactoryAskKind | null;
  checks: FactoryCheck[];
  files: FactoryFile[];
  /** Pull request link, once opened. */
  pr: string | null;
  error: string | null;
  /** Every step it finished, oldest first. */
  history: FactoryStepRecord[];
  /** Why the host last refused to let it finish a step, until it does. */
  refused: string | null;
  /** The skills Spec planned for each step. */
  plan: FactoryPlanStep[];
  /** While watching: when the watch ends, and the automation doing it. */
  watchUntil: number | null;
  watchAutomationId: string | null;
  source: FactorySource | null;
}

export interface FactoryView {
  settings: FactorySettings[];
  work: FactoryWork[];
}

/** A learned skill a step owns, with how it has gone. */
export interface FactoryStepSkill {
  name: string;
  description: string;
  version: number;
  /** Uses Factory accepted first time, and ones refused, sent back or disagreed with. */
  used: number;
  corrected: number;
  /** Other steps that borrowed it. */
  borrowedBy: FactoryStep[];
}

/** A step: its rules from `.factory/steps/<step>/RULES.md`, and the learned skills it owns, kept by n8n Loop. */
export interface FactoryStepKit {
  step: FactoryStep;
  rules: string[];
  skills: FactoryStepSkill[];
}

/** One project's `.factory/` folder as it is in its main checkout. */
export interface FactoryFolder {
  projectId: string;
  /** False until Factory is set up there. */
  exists: boolean;
  root: string | null;
  steps: FactoryStepKit[];
  /** Whether steps can learn skills: n8n Loop keeps them with the project's memory, so not while it is off. */
  learning: boolean;
  /**
   * Factory's own memory, kept apart from n8n Loop's: `.factory/memory.md`, then the lessons of every merged piece of
   * work (`work/<slug>/lessons.md`). Each piece writes only its own file, so branches never conflict over it.
   */
  memory: string;
  /** Every merged piece's `work/<slug>/mistakes.md`, newest first. */
  mistakes: string;
}

/** A file from a piece of work's folder, for the proof viewer. */
export interface FactoryFileContent {
  path: string;
  text: string | null;
  /** A data URL, for images. */
  image: string | null;
}
