import {randomUUID} from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {join} from 'node:path';

import type {
  ResponsibilityProbe,
  SimulationReport,
  SimulationRound,
} from '@n8n-loop/protocol/host-api/factory-responsibility';

import {runProbes} from './factory-probes';
import {localRepos} from './git';

/**
 * The simulator plays production. With no Sentry and no CI, nothing breaks on its own, so it breaks things: in a scratch
 * worktree on a `sim/` branch it makes a change that should fail a probe, runs the probes there, and records what it
 * broke. What it broke is the ground truth, kept apart from the signals the monitor reads, so detection can be scored:
 * caught, missed, and (from rounds that broke nothing) false alarms. It never touches the user's checkout or branches.
 */

export interface Fault {
  name: string;
  /** The file's new text, or null when this fault doesn't fit the file. */
  apply(text: string): string | null;
}

const COMPARISONS: Record<string, string> = {
  '===': '!==',
  '!==': '===',
  '<=': '>',
  '>=': '<',
  '<': '>=',
  '>': '<=',
};

export const FAULTS: Fault[] = [
  {
    // Logic that still compiles: only a test that exercises it notices.
    name: 'flip-comparison',
    apply: text => {
      const lines = text.split('\n');

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (/^\s*(\/\/|\*|\/\*)/.test(line) || /['"`].*[<>=].*['"`]/.test(line))
          continue;

        const m = /\s(===|!==|<=|>=|<|>)\s/.exec(line);
        if (!m) continue;

        lines[i] =
          line.slice(0, m.index) +
          ` ${COMPARISONS[m[1]!]} ` +
          line.slice(m.index + m[0].length);

        return lines.join('\n');
      }

      return null;
    },
  },
  {
    // Fails the typecheck, and any test that imports the file.
    name: 'break-syntax',
    apply: text => `${text.trimEnd()}\n)(\n`,
  },
  {
    // Fails anything that loads the file; a file nothing loads goes unnoticed, as in real life.
    name: 'throw-on-load',
    apply: text => `throw new Error('simulated fault');\n${text}`,
  },
];

const SOURCE = /\.(ts|tsx|js|mjs|cjs)$/;
const SKIP =
  /(^|\/)(node_modules|dist|build|\.factory|test|tests|__tests__)\/|\.(test|spec|d)\.[a-z]+$/;

/** A small seeded generator, so a round can be told again from its id. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Simulator {
  constructor(private readonly dir: string) {}

  private truthFile(responsibilityId: string): string {
    return join(this.dir, 'truth', `${responsibilityId}.jsonl`);
  }

  /** Every round it has played for a responsibility, as scored. */
  rounds(responsibilityId: string): SimulationRound[] {
    const file = this.truthFile(responsibilityId);
    if (!existsSync(file)) return [];

    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l) as SimulationRound);
  }

  report(responsibilityId: string): SimulationReport {
    return reportOf(this.rounds(responsibilityId));
  }

  /**
   * One round: a scratch worktree of `ref`, optionally broken with a fault, then the probes. `seed` picks the fault and
   * the file. The worktree and branch are removed afterwards, whatever happens.
   */
  async round(
    root: string,
    ref: string,
    responsibilityId: string,
    run: {
      probes: ResponsibilityProbe[];
      setup?: string;
      injected: boolean;
      seed: number;
    },
    /** A tree to copy dependencies from isn't assumed: `setup` installs them. */
  ): Promise<SimulationRound> {
    const id = randomUUID().slice(0, 8);
    const started = Date.now();
    const tree = join(this.dir, 'scratch', `${responsibilityId}-${id}`);
    const branch = `sim/${id}`;
    let fault: string | null = null;
    let file: string | null = null;

    try {
      mkdirSync(join(this.dir, 'scratch'), {recursive: true});
      await localRepos.git(root, ['worktree', 'add', '-b', branch, tree, ref]);

      if (run.injected) {
        const broke = await this.inject(tree, run.seed);
        fault = broke?.fault ?? null;
        file = broke?.file ?? null;

        if (broke) {
          await localRepos.git(tree, ['add', '-A']);
          await localRepos.git(tree, [
            '-c',
            'user.name=Factory simulator',
            '-c',
            'user.email=factory@localhost',
            'commit',
            '--no-verify',
            '-q',
            '-m',
            `simulated fault: ${broke.fault} in ${broke.file}`,
          ]);
        }
      }

      const results = await runProbes(tree, run.probes, run.setup);
      const failed = results.some(r => !r.ok);
      // Nothing fit to break: that round was clean, whatever was asked.
      const broke = run.injected && !!fault;

      const round: SimulationRound = {
        id,
        at: started,
        injected: broke,
        fault,
        file,
        outcome: broke
          ? failed
            ? 'caught'
            : 'missed'
          : failed
            ? 'false-alarm'
            : 'clear',
        ms: Date.now() - started,
      };

      mkdirSync(join(this.dir, 'truth'), {recursive: true});
      appendFileSync(
        this.truthFile(responsibilityId),
        `${JSON.stringify(round)}\n`,
      );

      return round;
    } finally {
      await localRepos
        .git(root, ['worktree', 'remove', '--force', tree])
        .catch(() => rmSync(tree, {recursive: true, force: true}));

      await localRepos.git(root, ['worktree', 'prune']).catch(() => undefined);
      await localRepos
        .git(root, ['branch', '-D', branch])
        .catch(() => undefined);
    }
  }

  /** Breaks one file in the tree, choosing a fault and a file it fits; null when nothing fits. */
  private async inject(
    tree: string,
    seed: number,
  ): Promise<{fault: string; file: string} | null> {
    const next = seeded(seed);

    const files = (await localRepos.git(tree, ['ls-files']))
      .split('\n')
      .filter(f => f && SOURCE.test(f) && !SKIP.test(f));

    // Try faults in a seeded order, each on seeded files, until one fits.
    const faults = [...FAULTS].sort(() => next() - 0.5);

    for (const fault of faults) {
      const order = [...files].sort(() => next() - 0.5);

      for (const f of order) {
        const full = join(tree, f);
        const text = readFileSync(full, 'utf8');
        const changed = fault.apply(text);
        if (changed === null || changed === text) continue;
        writeFileSync(full, changed);

        return {fault: fault.name, file: f};
      }
    }

    return null;
  }
}

export function reportOf(rounds: SimulationRound[]): SimulationReport {
  const injected = rounds.filter(r => r.injected);
  const caught = injected.filter(r => r.outcome === 'caught').length;

  return {
    rounds: [...rounds].sort((a, b) => b.at - a.at).slice(0, 50),
    injected: injected.length,
    caught,
    missed: injected.length - caught,
    falseAlarms: rounds.filter(r => r.outcome === 'false-alarm').length,
    clean: rounds.filter(r => !r.injected).length,
    recall: injected.length ? caught / injected.length : null,
  };
}
