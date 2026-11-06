import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, realpathSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {
  CloudSandbox,
  daytona,
  httpsRemote,
  localBoxes,
  SandboxError,
} from '../src/index.ts';

function originRepo(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'rokura-origin-')));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8'}).trim();

  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-qm', 'first');

  return dir;
}

test('a cloud sandbox makes its box on first use, clones and works on the thread branch', async () => {
  const origin = originRepo();
  const provider = localBoxes(
    realpathSync(mkdtempSync(path.join(tmpdir(), 'rokura-box-'))),
  );

  const saved: string[] = [];
  const progress: string[] = [];
  const sandbox = new CloudSandbox({
    provider,
    repos: [{name: 'app', origin: async () => ({url: origin})}],
    branch: 'rokura/t1',
    onBox: id => saved.push(id),
    onProgress: m => progress.push(m),
  });

  assert.equal(provider.boxes.size, 0, 'nothing made before first use');
  assert.equal(sandbox.resolve('a.txt'), `${provider.workdir}/app/a.txt`);
  assert.throws(() => sandbox.resolve('../x'), /outside the workspace/);

  // read, edit, exec, git
  assert.equal(await sandbox.readFile('a.txt'), 'one\n');
  await sandbox.writeFile('src/b.txt', 'two\n');
  const ls = await sandbox.exec('ls src && cat a.txt');
  assert.equal(ls.exitCode, 0);
  assert.match(ls.output, /b\.txt/);
  const dir = sandbox.mounts[0]!.path;
  assert.equal(
    await sandbox.git.git(dir, ['branch', '--show-current']),
    'rokura/t1',
  );

  await sandbox.git.git(dir, ['add', '-A']);
  await sandbox.git.git(dir, ['commit', '-qm', 'agent']);
  assert.equal(
    await sandbox.git.git(dir, ['log', '--format=%s', '-1']),
    'agent',
  );

  await assert.rejects(sandbox.git.git(dir, ['nope']), /git nope failed/);

  assert.equal(saved.length, 1);
  assert.deepEqual(progress, ['Starting cloud sandbox…', 'Cloning app…']);
  assert.equal(
    (await sandbox.run('git', ['status', '--short'], {cwd: dir})).exitCode,
    0,
  );

  await assert.rejects(
    sandbox.run('no-such-program-xyz', [], {cwd: dir}),
    (err: {code?: string}) => err.code === 'ENOENT',
  );

  // A second sandbox for the same thread reuses the box and the clone.
  await sandbox.stop();
  const again = new CloudSandbox({
    provider,
    repos: [{name: 'app', origin: async () => ({url: origin})}],
    branch: 'rokura/t1',
    boxId: saved[0],
  });

  assert.equal(await again.readFile('src/b.txt'), 'two\n');
  assert.equal(provider.boxes.get(saved[0]!), 'running');

  await again.destroy();
  assert.equal(provider.boxes.size, 0);
});

test('a timed-out command reports it', async () => {
  const provider = localBoxes(
    realpathSync(mkdtempSync(path.join(tmpdir(), 'rokura-box-'))),
  );

  const sandbox = new CloudSandbox({
    provider,
    repos: [{name: 'app', origin: async () => ({url: originRepo()})}],
    branch: 'rokura/t2',
  });

  const res = await sandbox.exec('sleep 5', {timeoutMs: 1000});
  assert.equal(res.timedOut, true);
});

test('ssh remotes are cloned over https', () => {
  assert.equal(
    httpsRemote('git@github.com:acme/app.git'),
    'https://github.com/acme/app.git',
  );

  assert.equal(
    httpsRemote('ssh://git@github.com/acme/app.git'),
    'https://github.com/acme/app.git',
  );

  assert.equal(httpsRemote('https://x.dev/a.git'), 'https://x.dev/a.git');
});

test('daytona splits stdout from stderr and talks to the toolbox', async () => {
  const calls: string[] = [];
  const provider = daytona({
    apiKey: 'k',
    apiUrl: 'https://d.test/api',
    fetch: (async (url: string, init: RequestInit) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      if (url.endsWith('/sandbox/b1'))
        return Response.json({
          id: 'b1',
          state: 'started',
          toolboxProxyUrl: 'https://tb.test/',
        });

      if (url.endsWith('/process/execute')) {
        const {command} = JSON.parse(String(init.body)) as {command: string};
        const marker = /(__rokura_stderr_[\w-]+__)/.exec(command)![1];

        return Response.json({
          exitCode: 2,
          result: `out\n\n${marker}\nerr\n`,
        });
      }

      return new Response('nope', {status: 404});
    }) as typeof fetch,
  });

  const res = await provider.exec('b1', 'thing');
  assert.deepEqual(res, {exitCode: 2, stdout: 'out\n', stderr: 'err\n'});
  assert.ok(calls.includes('POST https://tb.test/b1/process/execute'));
  assert.equal(await provider.stat('b1', '/missing'), undefined);
});

test('a refused daytona key is a sandbox error, not a model one', async () => {
  const provider = daytona({
    apiKey: 'wrong',
    apiUrl: 'https://d.test/api',
    fetch: (async () =>
      Response.json(
        {statusCode: 401, message: 'Invalid credentials'},
        {status: 401},
      )) as typeof fetch,
  });

  await assert.rejects(provider.create({labels: {}}), (err: unknown) => {
    assert.ok(err instanceof SandboxError);
    assert.equal(err.source, 'sandbox');
    assert.ok(err.unauthorized);
    assert.match(err.message, /Daytona didn't accept/);

    return true;
  });
});
