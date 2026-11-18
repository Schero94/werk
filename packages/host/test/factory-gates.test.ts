import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  prBodyProblem,
  perfProblem,
  proveProblem,
  reproProblem,
  reviewProblem,
  verifyProblem,
} from '../src/factory-gates.ts';

const summary =
  '# Summary\n- Typecheck: ok\n- Lint: ok\n- Tests: ok\n## Performance\n300 threads, 2000 files, 40 MCP servers: open 48 ms p50, 91 ms p95; main was 52 ms.\n![after](proof/after.png)\n';

test('repro: a screenshot counts only when it is named as the before', () => {
  assert.match(
    reproProblem([{path: 'proof/cmdk.png', text: ''}])!,
    /None of the proof/,
  );

  assert.equal(
    reproProblem([{path: 'proof/repro-nothing.png', text: ''}]),
    null,
  );

  assert.equal(reproProblem([{path: 'proof/red.log', text: '1 failed'}]), null);

  assert.match(
    reproProblem([{path: 'proof/a.log', text: 'all good'}])!,
    /None of the proof/,
  );
});

test('prove: needs a summary with typecheck, lint and tests, and nothing skipped', () => {
  const base = {changed: ['a.ts'], checkProof: []};
  assert.match(proveProblem({...base, summary: null})!, /summary\.md/);
  assert.match(
    proveProblem({...base, summary: '- Typecheck: ok'})!,
    /lint, tests/,
  );

  assert.match(
    proveProblem({...base, summary: `${summary}- Tests: skipped\n`})!,
    /wasn't done/,
  );

  assert.equal(
    proveProblem({
      ...base,
      summary: `${summary}- Cloud thread: not driven. Waived by user\n`,
    }),
    null,
  );

  assert.match(
    proveProblem({
      ...base,
      checkProof: [{path: 'proof/c.log', text: 'code-level only'}],
      summary,
    })!,
    /wasn't done/,
  );
});

test('prove: a change that can be seen needs screenshots, embedded in the summary', () => {
  const ui = {changed: ['x/app.tsx']};
  assert.match(
    proveProblem({...ui, summary, checkProof: [{path: 'p.log', text: ''}]})!,
    /no check has a screenshot/,
  );

  assert.match(
    proveProblem({
      ...ui,
      summary: summary.replace('![after](proof/after.png)', ''),
      checkProof: [{path: 'proof/a.png', text: ''}],
    })!,
    /embed the before and after/,
  );

  assert.equal(
    proveProblem({
      ...ui,
      summary,
      checkProof: [{path: 'proof/a.png', text: ''}],
    }),
    null,
  );
});

test('review: design and code sections, a named reference, no open findings', () => {
  assert.match(reviewProblem('Looks right.')!, /## Design/);
  assert.match(reviewProblem('## Design\n## Code\n')!, /Reference/);
  assert.match(
    reviewProblem('## Design\nReference: a.tsx\n## Code\n- [ ] Too long\n')!,
    /1 finding is still open/,
  );

  assert.equal(
    reviewProblem('## Design\nReference: a.tsx\n- [x] ok\n## Code\n- [x] ok\n'),
    null,
  );
});

test('verify: what the verifier could not run blocks unless the user waived it', () => {
  assert.match(verifyProblem('Could not run the app.')!, /didn't run/);
  assert.equal(
    verifyProblem('Could not run the app. Waived by user: no display.'),
    null,
  );

  assert.equal(verifyProblem('Agree. Ran all of it.'), null);
});

test('pr: the description has the screenshots the summary has', () => {
  assert.match(prBodyProblem('Fixes it', summary)!, /no screenshots/);
  assert.equal(prBodyProblem('![a](https://x/a.png)', summary), null);
  assert.equal(prBodyProblem('Fixes it', '- Typecheck: ok'), null);
});

test('performance: timed on a large dataset, with numbers and something to compare with', () => {
  const head = '## Performance\n';
  assert.match(perfProblem('# Summary')!, /Performance/);
  assert.match(perfProblem(`${head}opens in 40 ms, before 50 ms`)!, /dataset/);
  assert.match(
    perfProblem(`${head}12 threads, 3 files: 40 ms, was 50 ms`)!,
    /dataset/,
  );

  assert.match(perfProblem(`${head}300 threads: fast, was ok`)!, /timings/);
  assert.match(perfProblem(`${head}300 threads: 40 ms`)!, /compare/);
  assert.equal(perfProblem(`${head}300 threads: 40 ms, main was 50 ms`), null);
  assert.equal(perfProblem(`${head}Waived by user: no UI cost`), null);
});
