import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {deployCloudRun} from './release-cloud-run.mjs';

const source = 'a'.repeat(40);
const digest = 'sha256:' + 'c'.repeat(64);
const previous = 'sha256:' + 'b'.repeat(64);
const image = 'test.pkg.dev/project/repo/server';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'werk-cloud-test-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  const commands = [];
  const state = {name: 'service-old', digest: previous};
  const config = {
    source,
    image,
    project: 'test',
    region: 'europe',
    service: 'service',
    health: 'https://service.invalid/api/health',
    summary: join(cwd, 'summary'),
    output: join(cwd, 'output'),
    capture(cmd, args) {
      if (cmd === 'git') return source;
      if (args[1] === 'services')
        return JSON.stringify({
          status: {traffic: [{percent: 100, revisionName: state.name}]},
        });
      assert.equal(args[1], 'revisions');

      return `${image}@${state.digest}`;
    },
    run(cmd, args) {
      commands.push([cmd, ...args]);

      if (cmd === 'docker') {
        assert(args.includes(`${image}:${source}`));
        writeFileSync(
          args[args.indexOf('--metadata-file') + 1],
          JSON.stringify({'containerimage.digest': digest}),
        );
      }

      if (args[1] === 'deploy') {
        assert(args.includes(`--image=${image}@${digest}`));
        assert(args.includes(`--revision-suffix=gh-${source}`));
        state.name = `service-gh-${source}`;
        state.digest = digest;
      }
    },
    waitForHealth: async url =>
      assert.equal(url, 'https://service.invalid/api/health'),
    request: async (url, options) => {
      assert.equal(options.redirect, 'error');

      if (url.pathname === '/api/events') {
        assert(options.headers['x-n8n-loop-api']);

        return new Response('', {status: 401});
      }

      return Response.json({client_id: url.href});
    },
  };

  return {config, state, commands};
}

test('pin the build digest, record both revisions and reuse an already served deployment', async t => {
  const {config, commands} = fixture(t);
  await deployCloudRun(config);
  assert.equal(commands.length, 3);
  assert.match(readFileSync(config.summary, 'utf8'), /service-old/);
  assert.equal(
    readFileSync(config.output, 'utf8'),
    `revision=service-gh-${source}\ndigest=${digest}\n`,
  );

  await deployCloudRun(config);
  assert.equal(commands.length, 3);
});

test('a failed serving, health, OAuth or client check cannot produce promotion outputs', async t => {
  for (const failure of ['revision', 'health', 'oauth', 'client']) {
    const {config, state} = fixture(t);
    const run = config.run;
    const request = config.request;

    config.run = (cmd, args) => {
      run(cmd, args);
      if (failure === 'revision') state.digest = previous;
    };

    if (failure === 'health')
      config.waitForHealth = async () => {
        throw new Error('offline');
      };

    config.request = (url, options) => {
      if (failure === 'oauth') return Response.json({client_id: 'wrong'});
      if (failure === 'client' && url.pathname === '/api/events')
        return new Response('', {status: 426});

      return request(url, options);
    };

    await assert.rejects(deployCloudRun(config));
    assert.throws(() => readFileSync(config.output), /ENOENT/);
  }
});
