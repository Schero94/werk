import {type ChildProcess, spawn} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';

import type {Handlers} from '@n8n-loop/host';
import {
  KeepAwakeMode,
  type KeepAwakeState,
} from '@n8n-loop/protocol/host-api/ipc';
import {powerSaveBlocker} from 'electron';

type KeepAwakeHandlers = Pick<Handlers, 'keepAwake' | 'setKeepAwake'>;

/** The choice as saved; anything unreadable is `off`, the default. */
function readMode(file: string): KeepAwakeMode {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as {mode?: unknown};
    const mode = KeepAwakeMode.safeParse(saved?.mode);

    return mode.success ? mode.data : 'off';
  } catch {
    return 'off';
  }
}

/**
 * On a Mac on power, `caffeinate -s` also holds off system sleep, which Electron's blocker can't ask for; `-w` ends it
 * with the app, even one that crashes. Best effort: without it, the blocker still holds off idle sleep.
 */
function caffeinate(): ChildProcess | undefined {
  if (process.platform !== 'darwin') return undefined;

  try {
    const child = spawn(
      '/usr/bin/caffeinate',
      ['-s', '-w', String(process.pid)],
      {stdio: 'ignore'},
    );

    child.on('error', err => console.error('caffeinate failed:', err));

    return child;
  } catch (err) {
    console.error('caffeinate failed:', err);

    return undefined;
  }
}

/**
 * Keeps the computer from going to sleep on its own while the user wants it to: while an agent is working, or always.
 * The host says when agents start and stop working (`DesktopShell.agentsWorking`), in main or in the server process.
 * The choice is saved in `file`, so it belongs to this computer, not to the account.
 *
 * It holds `prevent-app-suspension`, which keeps the system up but lets the screen turn off and lock, and on a Mac
 * `caffeinate -s` with it. Never `prevent-display-sleep`, which would keep an unattended screen on.
 */
export class KeepAwake {
  private mode: KeepAwakeMode;
  private working = false;
  /** The power save blocker held while the computer is kept awake. */
  private blocker: number | undefined;
  /** `caffeinate -s`, run alongside the blocker on a Mac. */
  private caffeinate: ChildProcess | undefined;
  /** What the window was last told, so it hears only of changes. */
  private told: KeepAwakeState;

  constructor(
    private readonly file: string,
    private readonly onChange: (state: KeepAwakeState) => void,
  ) {
    this.mode = readMode(file);
    this.told = this.hold();
  }

  get state(): KeepAwakeState {
    return {mode: this.mode, active: this.blocker !== undefined};
  }

  /** The host's word on whether any agent is working. */
  setWorking(working: boolean): void {
    this.working = working;
    this.update();
  }

  setMode(mode: KeepAwakeMode): KeepAwakeState {
    if (mode !== this.mode) {
      this.mode = mode;
      this.save();
    }

    this.update();

    return this.state;
  }

  handlers(): KeepAwakeHandlers {
    return {
      keepAwake: () => this.state,
      setKeepAwake: mode => this.setMode(mode),
    };
  }

  /** Holds the blocker while the computer should stay awake and lets it go once it needn't; the state that leaves. */
  private hold(): KeepAwakeState {
    const awake =
      this.mode === 'always' || (this.mode === 'agents' && this.working);

    if (awake && this.blocker === undefined) {
      this.blocker = powerSaveBlocker.start('prevent-app-suspension');
      this.caffeinate = caffeinate();
    } else if (!awake && this.blocker !== undefined) {
      powerSaveBlocker.stop(this.blocker);
      this.blocker = undefined;
      this.caffeinate?.kill();
      this.caffeinate = undefined;
    }

    return this.state;
  }

  private update(): void {
    const state = this.hold();
    if (state.mode === this.told.mode && state.active === this.told.active)
      return;
    this.told = state;
    this.onChange(state);
  }

  /** A choice that can't be saved still holds until the app quits. */
  private save(): void {
    try {
      mkdirSync(dirname(this.file), {recursive: true});
      writeFileSync(
        this.file,
        `${JSON.stringify({mode: this.mode}, null, 2)}\n`,
        'utf8',
      );
    } catch (err) {
      console.error('Failed to save keep-awake.json:', err);
    }
  }
}
