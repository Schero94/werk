import {
  FACTORY_STEP_KEYS,
  FACTORY_STEPS,
  type FactoryCheck,
  type FactoryMergeRule,
  type FactoryPlanStep,
  type FactoryStep,
  type FactoryStepRecord,
} from '@n8n-loop/protocol/host-api/factory';
import {z} from 'zod';

/** Fixed, so it can sit in the system prompt of every Factory thread; what this piece of work is, is in its context. */
export const FACTORY_SECTION = `Factory works one goal end to end in its own worktree and branch, one step per turn: ${FACTORY_STEPS.map(s => s.key).join(', ')}. When the context says this thread is Factory work:
- The context names the step you are on, its rules, the skills it owns and how each has gone, and the plan Spec made. Follow the rules. Load the skills the plan names for this step with load_skill. When none of your step's skills fits, load another step's: that is borrowing, and the host records it from what you load.
- Skills are how Factory gets better. n8n Loop keeps them, and every piece of work in this project sees a change at once. When a skill's steps were wrong or missing something, fix it with the skill tool in the same step (note, or update with a reason). When you worked out a procedure no skill had (reproducing a customer's state, driving the packaged app, replaying an event), create one, even if it takes long; the step you are on owns it.
- Keep what you make in the work's folder, which the context names: spec.md, proof/ (logs, screenshots, reports), mistakes.md (every mistake you made or caught: what happened, what it cost, the fix) and lessons.md (what should change how Factory works in this project). Commit them with the work. Never edit .factory/memory.md or another piece's folder; the host writes log.md.
- Finish a step only by calling factory_step. The host checks the proof before it accepts; when it refuses, fix what it says and call it again. When it accepts, end your turn: the next step starts in a turn of its own, maybe on another model.
- A questioner on another model may read Spec, Build and Prove before the host accepts them and ask what you missed. Treat each question as a real lead: look, fix, update the proof, then answer in factory_step's answers, saying honestly whether it made you change anything (the host checks). It reads your answers and may follow up. You make the final call: when you have answered and are sure, move on with proceed and your reason, even if it isn't satisfied. Every question you move on over is kept and checked against what happens to the work later, so don't overrule lightly and don't keep going round to please it.
- Once Prove passes its checks, a breaker on another model attacks the change in your worktree before Review. When it breaks it, Prove isn't accepted and the work goes back to Build with each break's repro: fix them, add a test that the repro now passes, and prove again. It checks earlier breaks first next time. It writes only under breaks/ in the work's folder; leave that folder alone.
- Prove as close to a customer as you can: the running app, a packaged build, a real customer's state. When no skill can reproduce a situation, create one with the skill tool before going on.
- Prove speed of everything you build or fix at the size a heavy user has, never on a demo seed: hundreds of threads, thousands of files, dozens of projects and MCP servers (pnpm loopctl seed scale). Time it there and against main; the host refuses Prove without a "## Performance" section in proof/summary.md that names the dataset, the timings and the comparison.
- Live tests run the app under test on a throwaway home with no live MCP servers or outside services in it; only models may be real. Do not point a test at your own connected services.
- Factory has its own memory, in the context. n8n Loop's long-term memory isn't used here: a fact goes in lessons.md, a procedure in a skill.
- The user approves the spec and the merge on the Factory page, not in the thread. Use ask_user only for a trade-off the spec doesn't settle.`;

/** What `factory_step` needs for each step, as the context tells it. Kept beside the checks the host makes. */
export const STEP_NEEDS: Record<FactoryStep, string> = {
  spec: 'spec.md in the work folder; checks: the "Done when" list, each something a command, a screenshot or a file can prove; plan: for each later step, the skills it will load and the ones missing that it must write, picked by how each has gone.',
  repro:
    'proof: files in proof/ that show the problem before any fix: a log with the failure in it, or a screenshot named repro-… or before-…. Install dependencies first when the worktree has no node_modules.',
  build: 'the change itself: files changed on the branch outside .factory/.',
  prove:
    'checks: every check from the spec, each with the proof file that shows it holds. Also proof/summary.md, the page the user approves from: what changed; a line per check with its proof; typecheck, lint and tests (or "n/a: why"); for a change that can be seen, the before and after screenshots embedded with ![…](path) next to the reference they should match. Nothing may say skipped or not run, unless the user waived it ("Waived by user: …" on that line, after you asked).',
  review:
    'proof: the review (e.g. proof/review.md) by a fresh subagent you started with spawn_agent in this step, given only the spec, the diff and the proof. Two sections: "## Design" (starts with "Reference: <the component it should match>"; compares layout, spacing, colours and behaviour with it, flags custom styles) and "## Code" (is it small, modular, readable; no side effects in render; logic in hooks or modules instead of piled into big components). Every finding is a checkbox; fix or answer it, then tick it. Open ones are refused.',
  verify:
    'verdict: agree or disagree, and confidence (low, medium or high: how sure you are, kept and compared with what happens after the merge), from a fresh subagent you started with spawn_agent (agent: "runner", which can run commands and the app; explore only reads) in this step that reran every proof from a clean start; proof: its report. A report that says something could not be run is refused. Disagree sends the work back to Build.',
  pr: 'pr: the pull request link. Everything committed and pushed first, proof files included (git ignores *.log: save as .txt or git add -f). The description has the spec, the checks and proof/summary.md with its screenshots embedded (link the committed files, e.g. https://github.com/<owner>/<repo>/blob/<branch>/<path>?raw=true). The PR holds only this work: the branch must not carry other commits.',
  merge:
    'merged: true, once the pull request is merged. Push the branch before merging so the last log entry goes with it.',
};

export const FactoryStepInput = z.object({
  step: z
    .enum(FACTORY_STEP_KEYS)
    .describe('The step you finished; the one the context says you are on.'),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .describe('What you did and why, in a short paragraph, for log.md.'),
  proof: z
    .array(z.string().min(1).max(500))
    .max(50)
    .optional()
    .describe(
      'Proof files this step made, relative to the work folder, e.g. proof/red.log.',
    ),
  checks: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(1000),
        proof: z.string().min(1).max(500).optional(),
      }),
    )
    .max(50)
    .optional()
    .describe(
      'Spec: the "Done when" checks. Prove: every check with its proof file.',
    ),
  plan: z
    .array(
      z.object({
        step: z.enum(FACTORY_STEP_KEYS),
        skills: z
          .array(z.string().min(1).max(100))
          .max(20)
          .describe('Skills from the list it will load, its own or borrowed.'),
        write: z
          .array(z.string().min(1).max(100))
          .max(10)
          .optional()
          .describe(
            'Skills it needs that no one has yet, by the name to create them under.',
          ),
      }),
    )
    .max(FACTORY_STEP_KEYS.length)
    .optional()
    .describe('Spec only: which skills each later step will use.'),
  verdict: z.enum(['agree', 'disagree']).optional().describe('Verify only.'),
  confidence: z
    .enum(['low', 'medium', 'high'])
    .optional()
    .describe(
      'Verify only: how sure you are the change holds. It is compared with what happens after the merge, so be honest: low when you could not run something or the change is wide.',
    ),
  answers: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        answer: z.string().max(4000),
        changed: z
          .boolean()
          .optional()
          .describe(
            'True when this question made you change the work or its proof. The host checks that something changed.',
          ),
      }),
    )
    .max(20)
    .optional()
    .describe(
      "Answers to the questioner's open questions and follow-ups, when the host held the step to ask them.",
    ),
  proceed: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .optional()
    .describe(
      'Move on with questions still open, and why. You decide; the questioner only advises. Kept and compared with what happens to the work after.',
    ),
  pr: z.string().url().optional().describe('PR only: the pull request link.'),
  merged: z.boolean().optional().describe('Merge only.'),
});
export type FactoryStepInput = z.infer<typeof FactoryStepInput>;

export const FactoryHandOffInput = z.object({
  goal: z
    .string()
    .trim()
    .min(1)
    .max(20_000)
    .describe(
      'What Factory should do, with what you found: links, errors, how to reproduce.',
    ),
  revert: z
    .boolean()
    .optional()
    .describe(
      'True when the regression came from the change you are watching: Factory undoes that change first, and the fix is separate work.',
    ),
});

/** A skill Factory can use, with the step that owns it (none for skills it didn't write) and how it has gone. */
export interface StepSkill {
  step: FactoryStep | null;
  name: string;
  description: string;
  version: number;
  used: number;
  corrected: number;
  /** The last time it was corrected, and why. */
  lastCorrection?: string;
}

/** What a Factory thread is told about its work at each turn. */
export function factoryRunContext(w: {
  title: string;
  goal: string;
  branch: string;
  folder: string;
  step: FactoryStep;
  merge: FactoryMergeRule;
  rules: string[];
  skills: StepSkill[];
  /** False while the project's memory is off: skills can be loaded but not written. */
  learning: boolean;
  plan: FactoryPlanStep[];
  checks: FactoryCheck[];
  history: FactoryStepRecord[];
  refused: string | null;
  memory: string;
}): string {
  const at = FACTORY_STEPS.findIndex(s => s.key === w.step);
  const step = FACTORY_STEPS[at] ?? FACTORY_STEPS[0];
  const own = w.skills.filter(s => s.step === w.step);
  const others = w.skills.filter(s => s.step && s.step !== w.step);

  const skill = (s: StepSkill) => {
    const record =
      s.used + s.corrected
        ? `${s.version ? `v${s.version}, ` : ''}went well ${s.used} of ${s.used + s.corrected} times`
        : `${s.version ? `v${s.version}, ` : ''}not used yet`;

    return `- ${s.name}${s.step && s.step !== w.step ? ` (${s.step})` : ''}: ${s.description || 'no description'} (${record}${s.lastCorrection ? `; last corrected: ${s.lastCorrection}` : ''})`;
  };

  const planned = w.plan.find(p => p.step === w.step);

  return [
    `This thread is Factory work "${w.title}", on branch \`${w.branch}\` in its own worktree. Its folder: \`${w.folder}/\`.`,
    `Goal, in the user's words:\n${w.goal}`,
    `You are on step ${at + 1} of ${FACTORY_STEPS.length}, ${step.label}: ${step.does}`,
    `factory_step needs: ${STEP_NEEDS[w.step]}`,
    `Rules for ${step.label} (\`.factory/steps/${w.step}/RULES.md\`):\n${w.rules.length ? w.rules.map(r => `- ${r}`).join('\n') : '- none'}`,
    `${step.label}'s skills:\n${own.length ? own.map(skill).join('\n') : '- none yet'}`,
    ...(others.length
      ? [`Other steps' skills, to borrow:\n${others.map(skill).join('\n')}`]
      : []),
    ...(planned
      ? [
          `Spec's plan for ${step.label}: load ${planned.skills.join(', ') || 'no skill'}${planned.write.length ? `; write ${planned.write.join(', ')}` : ''}. Depart from it when it's wrong, and say why in the summary.`,
        ]
      : []),
    ...(w.learning
      ? []
      : [
          "Skills can't be saved here: the project's memory is off, and n8n Loop keeps skills with it. Put procedures in lessons.md.",
        ]),
    ...(w.checks.length
      ? [
          `Checks in the spec:\n${w.checks.map(c => `- [${c.proof ? 'x' : ' '}] ${c.text}${c.proof ? ` (\`${c.proof}\`)` : ''}`).join('\n')}`,
        ]
      : []),
    ...(w.history.length
      ? [
          `Done so far:\n${w.history.map(h => `- ${h.step}: ${h.summary.split('\n')[0]}`).join('\n')}`,
        ]
      : []),
    ...(w.refused
      ? [`The host last refused factory_step because: ${w.refused}`]
      : []),
    `Merging: ${w.merge === 'auto' ? 'on its own once Verify agreed.' : 'only after the user approves it on the Factory page.'}`,
    `Factory's memory for this project:\n${w.memory.trim() || 'Nothing yet.'}`,
  ].join('\n\n');
}

/** What a watch automation's run is asked: look for regressions since the merge, and hand them back to Factory. */
export function watchPrompt(w: {
  title: string;
  pr: string | null;
  mergedAt: number;
  until: number;
}): string {
  const when = (t: number) => new Date(t).toISOString();

  return `Factory merged "${w.title}"${w.pr ? ` (${w.pr})` : ''} at ${when(w.mergedAt)}. Until ${when(w.until)}, check whether it caused a regression: failing checks on the default branch (run the project's typecheck and tests on a clean checkout), and new errors or reports in whatever services this project has connected.

If you find one this change could have caused, call factory_hand_off with revert: true and what you found (links, errors, how to reproduce): Factory undoes the change first, then fixes it as separate work. For one it didn't cause, call it without revert. If not, say what you checked in one line.`;
}
