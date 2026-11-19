import path from 'node:path';

import {z} from 'zod';

import type {Sandbox} from '../../../execution/sandbox.ts';
import {toolFromDef, ok} from './define-tool.ts';

const MAX_LIST_ENTRIES = 500;
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.turbo',
  '.next',
]);

export const listFiles = toolFromDef({
  description:
    "List files in the workspace, respecting .gitignore. Optionally filter with a glob like '**/*.ts'.",
  concurrent: true,
  schema: z.object({
    path: z
      .string()
      .optional()
      .describe('Directory in the workspace (default: the workspace root)'),
    glob: z.string().optional(),
  }),
  paths: ({path: dir}) => (dir ? [dir] : []),
  async run({path: dir = '.', glob}, {sandbox, signal}) {
    const locations = sandbox.locate(dir);
    const files: string[] = [];

    for (const {mount, abs} of locations) {
      const found = await filesIn(sandbox, abs, glob, signal);
      files.push(
        ...(locations.length > 1
          ? found.map(f => `${mount.name}/${f}`)
          : found),
      );
    }

    const shown = files.slice(0, MAX_LIST_ENTRIES);
    const more =
      files.length > shown.length
        ? `\n\n[${files.length - shown.length} more files not shown]`
        : '';

    return ok(
      shown.join('\n') + more || '(no files)',
      `Listed ${files.length} files in ${dir}`,
    );
  },
});

async function filesIn(
  sandbox: Sandbox,
  dir: string,
  glob: string | undefined,
  signal: AbortSignal,
): Promise<string[]> {
  const args = [
    '--files',
    '--hidden',
    '-g',
    '!.git',
    ...(glob ? ['-g', glob] : []),
  ];

  let r: Awaited<ReturnType<Sandbox['run']>>;

  try {
    r = await sandbox.run('rg', args, {cwd: dir, signal});
  } catch (err) {
    if ((err as {code?: unknown}).code === 'ENOENT')
      return walk(sandbox, dir, glob);
    throw err;
  }

  // rg exits 1 when nothing matches.
  if (r.exitCode === 1) return [];
  if (r.exitCode !== 0)
    throw new Error(
      r.stderr.trim() || `ripgrep exited with code ${r.exitCode}`,
    );

  return r.stdout.split('\n').filter(Boolean).sort();
}

async function walk(
  sandbox: Sandbox,
  root: string,
  glob?: string,
): Promise<string[]> {
  const re = glob ? globToRegExp(glob) : null;
  const out: string[] = [];

  const visit = async (dir: string) => {
    for (const entry of await sandbox.readDir(dir)) {
      if (out.length > MAX_LIST_ENTRIES * 4) return;
      const abs = path.join(dir, entry.name);

      if (entry.dir) {
        if (!IGNORED_DIRS.has(entry.name)) await visit(abs);
      } else {
        const rel = path.relative(root, abs).split(path.sep).join('/');
        if (!re || re.test(rel)) out.push(rel);
      }
    }
  };

  await visit(root);

  return out.sort();
}

function globToRegExp(glob: string): RegExp {
  const src = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '\uE000')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\uE000/g, '(?:.*/)?');

  return new RegExp(glob.includes('/') ? `^${src}$` : `(?:^|/)${src}$`);
}
