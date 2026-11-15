import type {Dirent} from 'node:fs';
import {readdir, readFile, realpath} from 'node:fs/promises';
import path from 'node:path';

import {LOAD_SKILL, type SkillInfo} from '@n8n-loop/protocol';
import {z} from 'zod';

import type {ToolProvider} from '../providers.ts';
import {clip, defineTool, fail, ok, toolFromDef} from '../tools/define-tool.ts';
import {frontmatter, listSkills, skillRoots} from './skills.ts';

const MAX_FILE_CHARS = 100_000;
const MAX_LISTED_FILES = 100;
const MAX_DEPTH = 4;

/**
 * The skills shipped with the app (`appDir`) and in the home folder's and the project's `.agents/skills`, as a list in
 * the context and a tool that loads one. A project skill replaces a global one of the same name, and both replace the
 * app's. The list is read again at each turn, so a skill saved
 * mid-session shows up in the next reminder; the tool reads the files when called, so edits show up too. The tool and its guidance are there even
 * without skills, so saving the first one changes the context rather than the system prompt and tool list.
 */
export async function skillsForSession(
  projectDirs: readonly string[],
  home?: string,
  appDir?: string,
): Promise<ToolProvider> {
  const scan = () => scanSkills(projectDirs, home, appDir);
  let byName = await scan();

  const body = `Skills are instructions for specific kinds of tasks, saved by the user or shipped with the app; the context lists them. Before starting a task that matches a skill's description, call ${LOAD_SKILL} with its name and follow what it says.`;

  const refreshContext = async () => {
    byName = await scan();

    return renderList(byName);
  };

  const loadSkill = defineTool({
    description:
      'Load a skill from the Skills list in the context: its instructions and the other files in its folder. ' +
      'Pass file to read one of those files.',
    schema: z.object({
      name: z.string().describe("The skill's name, as listed"),
      file: z
        .string()
        .optional()
        .describe(
          "A file in the skill's folder, relative to it, e.g. scripts/deploy.sh",
        ),
    }),
    async run({name, file}) {
      // A skill saved after the session started isn't in the map yet: look again before giving up.
      if (!byName.has(name)) byName = await scan();
      const skill = byName.get(name);
      if (!skill)
        return fail(
          `No skill named "${name}". Skills: ${[...byName.keys()].sort().join(', ') || '(none)'}`,
        );
      const dir = await realpath(path.dirname(skill.file));

      if (file) {
        let target: string;

        try {
          target = await realpath(path.resolve(dir, file));
        } catch {
          return fail(`Skill ${name} has no file ${file}.`);
        }

        if (!target.startsWith(dir + path.sep))
          return fail(`${file} is outside skill ${name}'s folder.`);
        const text = await readFile(target, 'utf8');

        return ok(
          clip(text, MAX_FILE_CHARS),
          `Read ${file} from skill ${name}`,
        );
      }

      const text = await readFile(skill.file, 'utf8');
      const instructions = (frontmatter(text)?.body ?? text).trim();
      const files = (await listFiles(dir)).filter(f => f !== 'SKILL.md');
      const output = [
        `Skill folder: ${dir}`,
        clip(instructions, MAX_FILE_CHARS),
        ...(files.length
          ? [
              `Other files, read with ${LOAD_SKILL}'s file:\n${files.map(f => `- ${f}`).join('\n')}`,
            ]
          : []),
      ].join('\n\n');

      return ok(output, `Loaded skill ${name}`);
    },
  });

  return {
    tools: {[LOAD_SKILL]: toolFromDef(loadSkill)},
    sections: [
      {
        slot: 'skills',
        title: 'Skills',
        body,
        context: renderList(byName),
        refreshContext,
      },
    ],
  };
}

function renderList(byName: Map<string, SkillInfo>): string {
  const listed = [...byName.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  return listed.length
    ? listed
        .map(
          s =>
            `- ${s.name}: ${s.description}${s.scope === 'project' ? ' (this project)' : s.scope === 'app' ? ' (built in)' : ''}`,
        )
        .join('\n')
    : 'No skills saved.';
}

const PRECEDENCE: Record<SkillInfo['scope'], number> = {
  app: 0,
  global: 1,
  project: 2,
};

/** The skills by name; a project skill replaces a global one of the same name, and both replace the app's. */
async function scanSkills(
  projectDirs: readonly string[],
  home?: string,
  appDir?: string,
): Promise<Map<string, SkillInfo>> {
  const {skills} = await listSkills(
    null,
    skillRoots(projectDirs, home, appDir),
  );

  const byName = new Map<string, SkillInfo>();

  for (const s of skills) {
    const prev = byName.get(s.name);
    if (!prev || PRECEDENCE[s.scope] > PRECEDENCE[prev.scope])
      byName.set(s.name, s);
  }

  return byName;
}

/** Files under `dir`, relative to it, skipping hidden ones. */
async function listFiles(
  dir: string,
  rel = '',
  depth = 0,
  out: string[] = [],
): Promise<string[]> {
  if (depth > MAX_DEPTH || out.length >= MAX_LISTED_FILES) return out;
  let entries: Dirent[];

  try {
    entries = await readdir(path.join(dir, rel), {withFileTypes: true});
  } catch {
    return out;
  }

  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.') || out.length >= MAX_LISTED_FILES) continue;
    const p = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) await listFiles(dir, p, depth + 1, out);
    else out.push(p);
  }

  return out;
}
