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
 * Keeps the computer from going to sleep on its own while the user wants it to: while an agent is working, or always.
 * The host says when agents start and stop working (`DesktopShell.agentsWorking`), in main or in the server process.
 * The choice is saved in `file`, so it belongs to this computer, not to the account.
 *
 * It holds `prevent-app-suspension`, which keeps the system up but lets the screen turn off and lock; closing a
 * laptop's lid still puts it to sleep. Never `prevent-display-sleep`, which would keep an unattended screen on.
 */
export class KeepAwake {
  private mode: KeepAwakeMode;
  private working = false;
  /** The power save blocker held while the computer is kept awake. */
  private blocker: number | undefined;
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
    } else if (!awake && this.blocker !== undefined) {
      powerSaveBlocker.stop(this.blocker);
      this.blocker = undefined;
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
