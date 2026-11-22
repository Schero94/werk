import {host} from './host';

/**
 * What the app was left showing that's worth keeping (drafts, each place's last view, each project's place and side),
 * kept by the host so every window and device sees the same. Loaded once before the app renders, so reads stay
 * synchronous; writes go to the host after `delay`. Pure looks (theme, widths) stay in localStorage.
 */

const values = new Map<string, unknown>();
/** Keys written here and not yet sent: the host's echo of an older value mustn't overwrite them. */
const pending = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Map<string, Set<() => void>>();

/** Set once the old localStorage values were copied in, so a draft cleared since doesn't come back. */
const COPIED = 'copiedFromWindow';

/** Where each value was kept before the host had it. Left in place, so an older build still finds them. */
const LEGACY: Record<string, string> = {
  drafts: 'rokura.drafts',
  placeViews: 'rokura.placeViews',
  projectPlaces: 'rokura.projectPlaces',
};

const LEGACY_SIDE = 'rokura.machineSide.';

function legacyValues(): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  try {
    for (const [key, item] of Object.entries(LEGACY)) {
      const raw = localStorage.getItem(item);
      if (raw) out[key] = JSON.parse(raw) as unknown;
    }

    const sides: Record<string, string> = {};

    for (let i = 0; i < localStorage.length; i++) {
      const item = localStorage.key(i);
      if (item?.startsWith(LEGACY_SIDE))
        sides[item.slice(LEGACY_SIDE.length)] =
          localStorage.getItem(item) ?? 'local';
    }

    if (Object.keys(sides).length) out.machineSides = sides;
  } catch {
    // Unreadable: the app starts as on a new device.
  }

  return out;
}

function emit(key: string) {
  for (const l of listeners.get(key) ?? []) l();
}

function send(key: string) {
  clearTimeout(pending.get(key));
  pending.delete(key);
  void host
    .setViewState(key, values.get(key) ?? null)
    .catch((error: unknown) => {
      console.error(`Couldn't keep ${key}:`, error);
    });
}

/** Fetches the host's view state; the app renders after it. A host that can't answer leaves it empty. */
export async function loadViewState(): Promise<void> {
  let stored: Record<string, unknown> = {};

  try {
    stored = await host.getViewState();
  } catch (error) {
    console.error("Couldn't load view state:", error);
  }

  for (const [key, value] of Object.entries(stored)) values.set(key, value);

  if (!values.has(COPIED)) {
    for (const [key, value] of Object.entries(legacyValues())) {
      if (values.has(key)) continue;
      values.set(key, value);
      send(key);
    }

    values.set(COPIED, true);
    send(COPIED);
  }

  host.onViewStateChanged(({key, value}) => {
    if (pending.has(key)) return;
    if (JSON.stringify(values.get(key)) === JSON.stringify(value)) return;
    if (value === null) values.delete(key);
    else values.set(key, value);
    emit(key);
  });
}

// Typing just before quitting still reaches the host: the call is posted before the page goes.
globalThis.window?.addEventListener('beforeunload', () => {
  // Deleting the entry being visited is safe in a Map's iteration.
  for (const key of pending.keys()) send(key);
});

export const viewState = {
  get: (key: string): unknown => values.get(key),
  /** Keeps `value` (undefined forgets it), sent to the host after `delay` ms; later sets within it replace it. */
  set(key: string, value: unknown, delay = 0): void {
    if (value === undefined) values.delete(key);
    else values.set(key, value);
    clearTimeout(pending.get(key));
    pending.set(
      key,
      setTimeout(() => send(key), delay),
    );
  },
  /** Called when another window or device changes `key`. */
  subscribe(key: string, listener: () => void): () => void {
    let set = listeners.get(key);
    if (!set) listeners.set(key, (set = new Set()));
    set.add(listener);

    return () => set.delete(listener);
  },
};
