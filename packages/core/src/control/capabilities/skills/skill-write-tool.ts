import type {SkillInfo} from '@n8n-loop/protocol';
import {z} from 'zod';

import {errorMessage} from '../../../shared/errors.ts';
import {
  LEARNED_LIMITS,
  type LearnedSkills,
  SKILL_NAME,
} from '../../../skills/learned.ts';
import {frontmatter} from '../../../skills/skills.ts';
import {
  defineTool,
  fail,
  ok,
  type Tool,
  toolFromDef,
} from '../tools/define-tool.ts';

const Input = z.object({
  action: z
    .enum([
      'create',
      'update',
      'write_file',
      'remove_file',
      'note',
      'delete',
      'history',
      'restore',
    ])
    .describe(
      "create: a new learned skill. update: replace a learned skill's steps. write_file/remove_file: a script or reference file in a learned skill's folder. note: a lesson from using any listed skill. delete: remove a learned skill. history: its earlier versions. restore: put back an earlier version.",
    ),
  name: z
    .string()
    .max(63)
    .describe(
      "The skill's name: lowercase words joined by -, e.g. deploy-staging.",
    ),
  description: z
    .string()
    .max(LEARNED_LIMITS.descriptionChars)
    .optional()
    .describe(
      'create/update: when to use the skill, in one or two sentences naming the kind of task, so a later thread picks it at the right moment.',
    ),
  body: z
    .string()
    .optional()
    .describe(
      "create/update: the steps, as markdown, without frontmatter: what to do, in order, the commands and scripts to run and what to check. write_file: the file's contents.",
    ),
  file: z
    .string()
    .max(200)
    .optional()
    .describe(
      "write_file/remove_file: the file's path in the skill's folder, e.g. scripts/check.mjs.",
    ),
  text: z
    .string()
    .max(LEARNED_LIMITS.noteChars)
    .optional()
    .describe('note: the lesson, one or two sentences.'),
  version: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('restore: the version to put back, as history lists it.'),
  reason: z
    .string()
    .max(500)
    .optional()
    .describe(
      'Why: what went wrong, or what the change fixes. Needed for update, delete and restore.',
    ),
});

type Input = z.infer<typeof Input>;

export interface SkillWriteToolOptions {
  store: LearnedSkills;
  threadId: string;
  /** Every skill the thread sees, by name, read again: what a change may touch, and the list after it. */
  skills: () => Promise<Map<string, SkillInfo>>;
}

/**
 * The agent's tool for its learned skills: create, change and delete them, and note lessons on any skill it uses.
 * Saved straight away, without a card: every change is a revision the user can undo.
 */
export function skillWriteTool(opts: SkillWriteToolOptions): Tool {
  const {store, threadId} = opts;
  const meta = (reason?: string) => ({
    actor: `thread:${threadId}` as const,
    ...(reason?.trim() && {reason: reason.trim()}),
  });

  /** The skill, which must be one of this project's learned ones. */
  const ownSkill = async (name: string, skills: Map<string, SkillInfo>) => {
    const skill = skills.get(name);

    if (!skill || skill.scope !== 'learned') {
      const own = await store.names();
      if (own.includes(name))
        throw new Error(
          `The project's repository has its own skill named ${name}, which hides the learned one. Note on it instead.`,
        );
      throw new Error(
        skill
          ? `${name} isn't a learned skill (it is ${skill.scope === 'app' ? 'built in' : `in the ${skill.scope} skills folder`}), so it can't be changed here. Use note to record what you learned about it.`
          : `No learned skill named ${name}. Learned skills: ${(await store.names()).join(', ') || '(none)'}`,
      );
    }

    return skill;
  };

  async function run(input: Input): Promise<{output: string; summary: string}> {
    const name = input.name.trim();
    const skills = await opts.skills();

    switch (input.action) {
      case 'create': {
        if (!SKILL_NAME.test(name))
          throw new Error(
            'Name it in lowercase words joined by -, e.g. deploy-staging.',
          );
        const existing = skills.get(name);
        if (existing?.scope === 'learned')
          throw new Error(`${name} already exists. Use update to change it.`);
        if (existing)
          throw new Error(
            `A skill named ${name} already exists (${existing.scope === 'app' ? 'built in' : existing.scope}). Note on it, or pick another name.`,
          );
        if (!input.description?.trim() || !input.body?.trim())
          throw new Error('create needs description and body.');
        await store.writeSkill(
          name,
          {description: input.description, body: input.body},
          meta(input.reason ?? 'Created.'),
        );

        await opts.skills();

        return {
          output: `Created learned skill ${name}. It is in the skills list from the next turn on.`,
          summary: `Created skill ${name}`,
        };
      }

      case 'update': {
        const skill = await ownSkill(name, skills);
        if (!input.body?.trim() && !input.description?.trim())
          throw new Error('update needs the new body or description.');
        if (!input.reason?.trim())
          throw new Error('update needs reason: what the change fixes.');
        const current = (await store.read(name)) ?? '';
        const version = await store.writeSkill(
          name,
          {
            description: input.description?.trim() || skill.description,
            body:
              input.body?.trim() ||
              (frontmatter(current)?.body ?? current).trim(),
          },
          meta(input.reason),
        );

        await opts.skills();

        return {
          output: `Updated ${name} to version ${version}. The previous version can be restored from its history.`,
          summary: `Updated skill ${name}`,
        };
      }

      case 'write_file': {
        await ownSkill(name, skills);
        if (!input.file || input.body === undefined)
          throw new Error('write_file needs file and body.');
        await store.writeFile(name, input.file, input.body, meta(input.reason));

        return {
          output: `Saved ${input.file} in skill ${name}.`,
          summary: `Saved ${input.file} in ${name}`,
        };
      }

      case 'remove_file': {
        await ownSkill(name, skills);
        if (!input.file) throw new Error('remove_file needs file.');
        await store.removeFile(name, input.file, meta(input.reason));

        return {
          output: `Removed ${input.file} from skill ${name}.`,
          summary: `Removed ${input.file} from ${name}`,
        };
      }

      case 'note': {
        if (!skills.has(name))
          throw new Error(
            `No skill named ${name}. Skills: ${[...skills.keys()].sort().join(', ') || '(none)'}`,
          );
        if (!input.text?.trim()) throw new Error('note needs text.');
        await store.addNote(name, input.text, meta(input.reason));

        return {
          output: `Noted on ${name}. ${input.text.trim()}`,
          summary: `Noted on skill ${name}`,
        };
      }

      case 'delete': {
        await ownSkill(name, skills);
        if (!input.reason?.trim())
          throw new Error(
            'delete needs reason: why the skill is no longer useful.',
          );
        await store.remove(name, meta(input.reason));
        await opts.skills();

        return {
          output: `Deleted learned skill ${name}. Its files stay in history.`,
          summary: `Deleted skill ${name}`,
        };
      }

      case 'history': {
        const revisions = (await store.history(name)).filter(
          r => r.file === 'SKILL.md',
        );

        return {
          output: revisions.length
            ? revisions
                .map(
                  r =>
                    `- version ${r.version}, ${new Date(r.at).toISOString().slice(0, 10)}, by ${r.actor}${r.reason ? `: ${r.reason}` : ''}${r.after === null ? ' (deleted)' : ''}`,
                )
                .join('\n')
            : `${name} has no history.`,
          summary: `${revisions.length} versions of ${name}`,
        };
      }

      case 'restore': {
        if (!input.version) throw new Error('restore needs version.');
        if (!input.reason?.trim())
          throw new Error(
            'restore needs reason: why the earlier version was better.',
          );
        const skill = skills.get(name);
        if (skill && skill.scope !== 'learned') await ownSkill(name, skills);
        await store.restore(name, input.version, meta(input.reason));
        await opts.skills();

        return {
          output: `Restored ${name} to version ${input.version}.`,
          summary: `Restored skill ${name}`,
        };
      }
    }
  }

  return toolFromDef(
    defineTool({
      description:
        "Create, update or delete this project's learned skills, kept by n8n Loop rather than in the repository, and note lessons on any listed skill. Saved straight away; every change can be undone.",
      schema: Input,
      async run(input) {
        try {
          const {output, summary} = await run(input);

          return ok(output, summary);
        } catch (err) {
          return fail(errorMessage(err));
        }
      },
    }),
  );
}
