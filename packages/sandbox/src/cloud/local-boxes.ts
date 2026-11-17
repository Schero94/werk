import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync, rmSync} from 'node:fs';
import {mkdir, readdir, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {type BoxExecResult, type CloudProvider, notFound} from './provider.ts';

/**
 * A stand-in provider whose one box is a folder on this machine, for tests and for trying cloud threads without an
 * account. Commands run unisolated; it's not a sandbox.
 */
export function localBoxes(root: string): CloudProvider & {
  readonly boxes: ReadonlyMap<string, 'running' | 'stopped'>;
} {
  const boxes = new Map<string, 'running' | 'stopped'>();
  const workdir = path.join(root, 'workspace');

  const live = (id: string) => {
    if (boxes.get(id) !== 'running')
      throw new Error(`Box ${id} is not running`);
  };

  return {
    name: 'local',
    workdir,
    boxes,
    async create() {
      const id = randomUUID();
      mkdirSync(workdir, {recursive: true});
      boxes.set(id, 'running');

      return id;
    },
    async start(id) {
      if (!boxes.has(id)) throw new Error(`No box ${id}`);
      boxes.set(id, 'running');
    },
    async stop(id) {
      if (boxes.has(id)) boxes.set(id, 'stopped');
    },
    async delete(id) {
      boxes.delete(id);
      rmSync(workdir, {recursive: true, force: true});
    },
    exec(id, command, opts = {}) {
      live(id);

      return new Promise<BoxExecResult>((resolve, reject) => {
        const child = spawn('/bin/sh', ['-c', command], {
          cwd: opts.cwd ?? workdir,
          env: {...process.env, ...opts.env},
          timeout: opts.timeoutMs,
          killSignal: 'SIGKILL',
        });

        let stdout = '';
        let stderr = '';
        child.stdout.on('data', b => (stdout += b));
        child.stderr.on('data', b => (stderr += b));
        child.on('error', reject);
        child.on('close', (code, signal) =>
          resolve({
            exitCode: code ?? 137,
            stdout,
            stderr,
            timedOut: signal === 'SIGKILL',
          }),
        );
      });
    },
    async readFile(id, abs) {
      live(id);

      return readFile(abs, 'utf8').catch(() => {
        throw notFound(abs);
      });
    },
    async readBytes(id, abs) {
      live(id);

      return readFile(abs).catch(() => {
        throw notFound(abs);
      });
    },
    async writeFile(id, abs, data) {
      live(id);
      await mkdir(path.dirname(abs), {recursive: true});
      await writeFile(abs, data, 'utf8');
    },
    async list(id, abs) {
      live(id);

      return (await readdir(abs, {withFileTypes: true})).map(e => ({
        name: e.name,
        dir: e.isDirectory(),
      }));
    },
    async stat(id, abs) {
      live(id);

      return stat(abs).then(
        s => ({size: s.size, mtimeMs: s.mtimeMs}),
        () => undefined,
      );
    },
  };
}
