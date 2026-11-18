import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mock, test} from 'node:test';

import type {FactoryQuestion} from '@n8n-loop/protocol/host-api/factory';
import {LocalSandbox} from '@n8n-loop/sandbox';

import {questionersOf} from '../src/factory-questions.ts';
import {computeStats} from '../src/factory-stats.ts';
import {factoryOf} from '../src/factory.ts';
import {connectInMemory, createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

function setUp() {
  const dataDir = mkdtempSync(join(tmpdir(), 'rokura-q-'));
  const host = createHost({env: testEnv(dataDir), loadCatalog: false});
  const client = connectInMemory(
    host.dispatcher(() => ({}) as never),
    host.events,
    {remote: true},
  );

  return {
    host,
    q: questionersOf(host.context),
    close: async () => {
      client.close();
      await host.dispose(100);
    },
  };
}

interface Standing {
  standing: {
    id: string;
    projectId: string;
    step: string;
    text: string;
    why: string;
    from: string;
    trial: boolean;
    asked: number;
    changed: number;
    dropped: boolean;
    createdAt: number;
  }[];
}

const seed = (s: ReturnType<typeof setUp>, over: object = {}) => {
  const priv = s.q as unknown as {
    read(): Standing;
    write(d: Standing): void;
  };

  const data = priv.read();

  data.standing.push({
    id: 'abc',
    projectId: 'p',
    step: 'build',
    text: 'Which callers did you not touch?',
    why: 'A missed caller breaks at runtime.',
    from: 'seed',
    trial: true,
    asked: 0,
    changed: 0,
    dropped: false,
    createdAt: 1,
    ...over,
  });

  priv.write(data);
};

const answer = (changed: boolean): FactoryQuestion => ({
  id: 's:abc:1234',
  step: 'build',
  round: 1,
  text: 'q',
  why: 'w',
  must: false,
  answer: 'a',
  changed,
});

test('a question that changes the work stays and leaves trial', async () => {
  const s = setUp();

  try {
    seed(s, {asked: 1});
    s.q.answered([answer(true)]);
    const [one] = s.q.view().standing;
    assert.equal(one!.changed, 1);
    assert.equal(one!.trial, false);
    assert.equal(one!.dropped, false);
  } finally {
    await s.close();
  }
});

test('a question on trial that never changes anything is dropped sooner', async () => {
  const s = setUp();

  try {
    seed(s, {asked: 4});
    s.q.answered([answer(false)]);
    assert.equal(s.q.view().standing[0]!.dropped, true);
  } finally {
    await s.close();
  }
});

test('a question that has yielded is kept however often it is asked', async () => {
  const s = setUp();

  try {
    seed(s, {asked: 20, changed: 1, trial: false});
    s.q.answered([answer(false)]);
    assert.equal(s.q.view().standing[0]!.dropped, false);
  } finally {
    await s.close();
  }
});

test('a standing question the agent overruled on work that went wrong is vindicated', async () => {
  const s = setUp();

  try {
    seed(s, {asked: 3, projectId: 'p'});
    await s.q.learn(
      {
        id: 'w',
        projectId: 'p',
        title: 't',
        goal: 'g',
        history: [],
        questions: [
          {...answer(false), status: 'overruled', overruledWhy: 'sure'},
        ],
      } as never,
      'It regressed.',
    );

    const [one] = s.q.view().standing;
    assert.equal(one!.vindicated, 1);
    assert.equal(one!.trial, false);

    // Vindicated counts as yield: asked often with no change, it still isn't dropped.
    s.q.answered([answer(false)]);
    assert.equal(s.q.view().standing[0]!.dropped, false);
  } finally {
    await s.close();
  }
});

test('a removed question is kept as dropped so it is not learned again', async () => {
  const s = setUp();

  try {
    seed(s);
    s.q.remove('abc');
    assert.equal(s.q.view().standing[0]!.dropped, true);
  } finally {
    await s.close();
  }
});

test('with no model to reach, a questioner says so instead of passing the step silently', async () => {
  const s = setUp();

  try {
    await assert.rejects(
      s.q.ask(
        {
          id: 'w',
          projectId: 'p',
          goal: 'g',
          checks: [],
          history: [],
          base: null,
        } as never,
        'spec',
        'summary',
        '/nowhere',
        '/nowhere',
      ),
    );
  } finally {
    await s.close();
  }
});

const usage = {
  inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
  outputTokens: {total: 5, text: 5, reasoning: 0},
};

/** A language model that streams the given replies in order. */
function fakeModel(replies: unknown[][]) {
  let next = 0;

  return {
    specificationVersion: 'v4',
    provider: 'fake',
    modelId: 'fake',
    supportedUrls: {},
    async doGenerate() {
      throw new Error('unused');
    },
    async doStream() {
      const chunks = replies[next++] ?? [];

      return {
        stream: new ReadableStream({
          start(c) {
            for (const chunk of chunks) c.enqueue(chunk);
            c.close();
          },
        }),
      };
    },
  };
}

test('before it asks, a questioner researches read-only and the page sees what it looked at', async () => {
  const s = setUp();
  const work = mkdtempSync(join(tmpdir(), 'rokura-q-work-'));
  writeFileSync(join(work, 'queue.ts'), 'export const retries = 3;\n');

  try {
    mock.method(s.q, 'modelFor', () => ({
      model: fakeModel([
        [
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'read_file',
            input: JSON.stringify({path: 'queue.ts'}),
          },
          {
            type: 'finish',
            usage,
            finishReason: {unified: 'tool-calls', raw: 'tool-calls'},
          },
        ],
        [
          {type: 'text-start', id: 't'},
          {type: 'text-delta', id: 't', delta: 'queue.ts:1 retries 3 times.'},
          {type: 'text-end', id: 't'},
          {type: 'finish', usage, finishReason: {unified: 'stop', raw: 'stop'}},
        ],
      ]),
      contextWindow: 100_000,
    }));

    mock.method(s.host.context, 'runtime', () => ({
      sandbox: new LocalSandbox({root: work, isolation: 'none'}),
    }));

    const seen: unknown[] = [];

    const found = await s.q.research(
      {id: 'w', projectId: 'p', threadId: null} as never,
      'spec',
      '<goal>retry</goal>',
      patch => seen.push(patch),
    );

    assert.equal(found.error, null);
    assert.equal(found.report, 'queue.ts:1 retries 3 times.');
    assert.deepEqual(found.lookups, [
      {service: 'workspace', what: 'read_file: queue.ts'},
    ]);

    // The page heard of the lookup while it ran, then of the report.
    assert.deepEqual(seen.at(-1), {
      lookups: [{service: 'workspace', what: 'read_file: queue.ts'}],
      research: 'queue.ts:1 retries 3 times.',
    });
  } finally {
    await s.close();
  }
});

test('research that cannot run leaves the questioner to ask from the work alone', async () => {
  const s = setUp();

  try {
    const found = await s.q.research(
      {id: 'w', projectId: 'p', threadId: null} as never,
      'build',
      'm',
    );

    assert.equal(found.report, null);
    assert.match(found.error!, /Research couldn't run/);
  } finally {
    await s.close();
  }
});

test('the numbers say how each questioner did and where one missed', () => {
  const base = {
    mergedAt: 1,
    history: [],
    sentBack: 0,
    touches: 0,
    source: null,
  };

  const asked = (changed: boolean): FactoryQuestion => ({
    id: 'x',
    step: 'build',
    round: 1,
    text: 't',
    why: 'w',
    must: false,
    changed,
  });

  const stats = computeStats([
    {...base, id: 'a', questions: [asked(true), asked(false)]},
    {...base, id: 'b', sentBack: 1, questions: [asked(false)]},
    {...base, id: 'c'},
  ]);

  const overruled: FactoryQuestion = {
    ...asked(false),
    status: 'overruled',
    claimedChanged: true,
    turns: [
      {from: 'agent', text: 'a', at: 1},
      {from: 'questioner', text: 'f', at: 2},
    ],
  };

  const more = computeStats([
    {...base, id: 'd', regressed: true, questions: [overruled]},
  ]).questioners.find(x => x.step === 'build')!;

  assert.equal(more.overruled, 1);
  assert.equal(more.overruledWrong, 1);
  assert.equal(more.followUps, 1);
  assert.equal(more.overclaimed, 1);

  const build = stats.questioners.find(x => x.step === 'build')!;
  assert.equal(build.rounds, 2);
  assert.equal(build.asked, 3);
  assert.equal(build.changed, 1);
  // Work b was sent back and its build questions changed nothing.
  assert.equal(build.missed, 1);
  assert.equal(stats.questioners.find(x => x.step === 'spec')!.asked, 0);
});

test('drills count and keep only the project they are run for', async () => {
  const s = setUp();
  const mistake = (id: string, projectId: string) => ({
    id,
    projectId,
    sentBack: 1,
    regressed: false,
    lastCorrection: 'It missed a caller.',
    history: [{step: 'build', model: 'claude-x', summary: 's'}],
  });

  mock.method(factoryOf(s.host.context), 'stored', () => [
    mistake('a', 'p'),
    mistake('b', 'p'),
    mistake('c', 'other'),
    // Never reached Build, so a Build drill has nothing to replay in it.
    {...mistake('d', 'other'), history: []},
  ]);

  const view = s.q.view();
  const count = (projectId: string, step: string) =>
    view.replayable.find(x => x.projectId === projectId && x.step === step)
      ?.count;

  assert.equal(count('p', 'build'), 2);
  assert.equal(count('other', 'build'), 1);
  assert.equal(count('p', 'spec'), 0);

  await s.q.drill('other', 'build');
  // No model can be reached here, so nothing was replayed: the score says 0 cases, not 0 of 2 caught.
  const p = await s.q.drill('p', 'build');
  assert.equal(p.projectId, 'p');
  assert.equal(p.cases, 0);

  const drills = s.q.view().drills;
  assert.deepEqual(drills.map(d => d.projectId).sort(), ['other', 'p']);

  await s.close();
});
