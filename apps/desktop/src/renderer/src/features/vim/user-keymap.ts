import {
  DEFAULT_KEYMAP,
  type VimKeymap,
} from '@n8n-werk/protocol/host-api/vim-keymap';
import {useSyncExternalStore} from 'react';

import {local} from '@/lib/host';

import {applyKeymapOps, keymapStarter, keymapTypes} from './keymap';

/** The keys in use: the default ones after the user's `keymap.ts`, and what was wrong with that file. */
interface UserKeymapState {
  keymap: VimKeymap;
  /** Why the file didn't run, or the calls in it that named no command; empty when all is well. */
  problems: readonly string[];
  /** Where the file is, to tell the user; empty until the host has said. */
  path: string;
  /** Whether the user was told the file is code that runs here, and chose to run it. It isn't run before. */
  trusted: boolean;
}

const DEFAULTS: UserKeymapState = {
  keymap: DEFAULT_KEYMAP,
  problems: [],
  path: '',
  trusted: false,
};

/** Set once, by the warning in Settings. */
const TRUST_KEY = 'rokura:vim-keymap-trusted';
let state = {...DEFAULTS, trusted: localStorage.getItem(TRUST_KEY) === '1'};
/** Stops following the file's saves; set while anyone wants the keys. */
let stopFollowing: (() => void) | undefined;
const listeners = new Set<() => void>();

/** What the host writes when the file isn't there, so there's always one to edit. */
const files = () => ({starter: keymapStarter(), types: keymapTypes()});

/** Asks the host to run the file again, made first when there's none; only a host on this computer has one. */
async function refresh(): Promise<void> {
  const api = local();
  if (!api || !state.trusted) return;

  try {
    const {ops, error, path} = await api.keymap(files());
    const {keymap, problems} = applyKeymapOps(ops);
    state = {
      ...state,
      keymap,
      problems: error ? [error, ...problems] : problems,
      path,
    };
  } catch {
    // Keep the keys in use; the next save tries again.
    return;
  }

  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  // The file is made and run when Vim-style navigation is on, and never for a user who leaves it off. Read again
  // each time it's turned on, for what was saved while it was off.
  if (!stopFollowing) {
    stopFollowing =
      local()?.onKeymapChanged(() => void refresh()) ?? (() => {});

    void refresh();
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopFollowing?.();
    stopFollowing = undefined;
  };
}

const unsubscribed = () => () => {};

/** The keys in use, following the user's `keymap.ts` as it's saved; the default ones while `enabled` is false. */
export const useUserKeymap = (enabled: boolean): UserKeymapState =>
  useSyncExternalStore(enabled ? subscribe : unsubscribed, () =>
    enabled ? state : DEFAULTS,
  );

/** The user read the warning in Settings and chose to run their `keymap.ts`. */
export function trustKeymapFile(): void {
  localStorage.setItem(TRUST_KEY, '1');
  state = {...state, trusted: true};
  for (const listener of listeners) listener();
  void refresh();
}

/** Opens `keymap.ts` in the user's editor. */
export async function openKeymapFile(): Promise<void> {
  await local()?.openKeymap(files());
  await refresh();
}
