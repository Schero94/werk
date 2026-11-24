import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, realpathSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {LOAD_SKILL} from '@n8n-loop/protocol';

import {skillsForSession} from '../../src/control/capabilities/skills/skill-tools.ts';
import type {RunContext} from '../../src/control/capabilities/tools/define-tool.ts';

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(file, text);
}

function setup() {
  const base = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'rokura-skill-tools-')),
  );

  const home = path.join(base, 'home');
  const project = path.join(base, 'project');
  mkdirSync(project, {recursive: true});

  return {base, home, project};
}

const ctx = {} as RunContext;

test('skills are listed in the context, a project skill replacing a global one of the same name', async () => {
  const {home, project} = setup();
  write(
    path.join(home, '.agents/skills/deploy/SKILL.md'),
    '---\ndescription: Global deploy.\n---\nGlobal.',
  );

  write(
    path.join(home, '.agents/skills/review/SKILL.md'),
    '---\ndescription: Reviews code.\n---\nReview.',
  );

  write(
    path.join(project, '.agents/skills/deploy/SKILL.md'),
    '---\ndescription: Ships it.\n---\nProject.',
  );

  const {tools, sections} = await skillsForSession([project], home);
  assert.deepEqual(Object.keys(tools), [LOAD_SKILL]);
  assert.equal(sections?.[0]?.slot, 'skills');
  assert.deepEqual(sections?.[0]?.context?.split('\n'), [
    '- deploy: Ships it. (this project)',
    '- review: Reviews code.',
  ]);

  assert.doesNotMatch(sections?.[0]?.body ?? '', /deploy/);
});

test("the app's own skills are listed and loaded, and a home or project skill of the same name replaces one", async () => {
  const {base, home, project} = setup();
  const app = path.join(base, 'app-skills');
  write(
    path.join(app, 'canvas/SKILL.md'),
    '---\nname: canvas\ndescription: Draws diagrams.\n---\nUse the kit.',
  );

  write(
    path.join(app, 'prototype/SKILL.md'),
    '---\nname: prototype\ndescription: Builds UI.\n---\nApp prototype.',
  );

  write(
    path.join(project, '.agents/skills/prototype/SKILL.md'),
    '---\ndescription: Our own way.\n---\nProject prototype.',
  );

  const {tools, sections} = await skillsForSession([project], home, app);
  assert.deepEqual(sections?.[0]?.context?.split('\n'), [
    '- canvas: Draws diagrams. (built in)',
    '- prototype: Our own way. (this project)',
  ]);

  const canvas = await tools[LOAD_SKILL]!.run({name: 'canvas'}, ctx);
  assert.ok(canvas.ok);
  assert.match(canvas.output, /Use the kit\./);
  const prototype = await tools[LOAD_SKILL]!.run({name: 'prototype'}, ctx);
  assert.match(prototype.output, /Project prototype\./);
});

test('without skills the tool and its guidance stay, so the first skill only changes the context', async () => {
  const {home, project} = setup();
  const withNone = await skillsForSession([project], home);
  write(
    path.join(project, '.agents/skills/deploy/SKILL.md'),
    '---\ndescription: Ships it.\n---\nProject.',
  );

  const withOne = await skillsForSession([project], home);
  assert.deepEqual(Object.keys(withNone.tools), [LOAD_SKILL]);
  assert.equal(withNone.sections?.[0]?.context, 'No skills saved.');
  assert.equal(withNone.sections?.[0]?.body, withOne.sections?.[0]?.body);
  assert.equal(
    withNone.tools[LOAD_SKILL]?.spec.description,
    withOne.tools[LOAD_SKILL]?.spec.description,
  );
});

test('a skill saved mid-session shows up when the context is read again, and can be loaded', async () => {
  const {home, project} = setup();
  const {tools, sections} = await skillsForSession([project], home);
  write(
    path.join(project, '.agents/skills/deploy/SKILL.md'),
    '---\ndescription: Ships it.\n---\nProject.',
  );

  assert.equal(
    await sections?.[0]?.refreshContext?.(),
    '- deploy: Ships it. (this project)',
  );

  assert.ok((await tools[LOAD_SKILL]!.run({name: 'deploy'}, ctx)).ok);
});

test("load_skill returns the instructions and files, and only reads inside the skill's folder", async () => {
  const {base, home, project} = setup();
  const dir = path.join(home, '.agents/skills/deploy');
  write(
    path.join(dir, 'SKILL.md'),
    '---\nname: deploy\ndescription: Ships it.\n---\n\nRun scripts/ship.sh.\n',
  );

  write(path.join(dir, 'scripts/ship.sh'), 'echo shipped\n');
  write(path.join(dir, '.hidden'), 'x');
  write(path.join(base, 'secret.txt'), 'secret');

  const {tools} = await skillsForSession([project], home);
  const load = tools[LOAD_SKILL]!;

  const loaded = await load.run({name: 'deploy'}, ctx);
  assert.ok(loaded.ok);
  assert.equal(
    loaded.output,
    `Skill: deploy\n\nSkill folder: ${dir}\n\nRun scripts/ship.sh.\n\nOther files, read with ${LOAD_SKILL}'s file:\n- scripts/ship.sh`,
  );

  const script = await load.run({name: 'deploy', file: 'scripts/ship.sh'}, ctx);
  assert.equal(script.output, 'echo shipped\n');

  const outside = await load.run(
    {name: 'deploy', file: '../../../../secret.txt'},
    ctx,
  );

  assert.equal(outside.ok, false);
  assert.match(outside.output, /outside skill deploy's folder/);

  const missing = await load.run({name: 'nope'}, ctx);
  assert.equal(missing.ok, false);
  assert.match(missing.output, /Skills: deploy/);
});

test('load_skill finds a namespaced skill by its bare name, and the reverse, and names the candidates when several match', async () => {
  const {home, project} = setup();
  const skill = (folder: string, name: string, body: string) =>
    write(
      path.join(project, `.agents/skills/${folder}/SKILL.md`),
      `---\nname: ${name}\ndescription: ${body}\n---\n${body}`,
    );

  skill('create-pr', 'n8n:create-pr', 'Opens a PR.');
  skill('review-a', 'n8n:review', 'Reviews A.');
  skill('review-b', 'acme:review', 'Reviews B.');
  skill('deploy', 'deploy', 'Ships it.');

  const {tools} = await skillsForSession([project], home);
  const load = tools[LOAD_SKILL]!;

  const bare = await load.run({name: 'create-pr'}, ctx);
  assert.ok(bare.ok, bare.output);
  assert.match(bare.output, /Opens a PR\./);
  // The agent learns the name as listed, though it asked by the folder's.
  assert.match(bare.output, /^Skill: n8n:create-pr\n/);
  assert.equal(bare.summary, 'Loaded skill n8n:create-pr');

  const prefixed = await load.run({name: 'n8n:deploy'}, ctx);
  assert.ok(prefixed.ok, prefixed.output);
  assert.match(prefixed.output, /Ships it\./);

  const ambiguous = await load.run({name: 'review'}, ctx);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.output, /could be any of: acme:review, n8n:review/);

  // A namespaced name only reaches a skill listed without one, not one under another namespace.
  assert.equal((await load.run({name: 'other:create-pr'}, ctx)).ok, false);
});
