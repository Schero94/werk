/**
 * Which file cards on the Changes page have their Monaco diff built. Building one takes 50-100 ms on the main
 * thread, so building it as its card scrolled into reach froze the page mid-scroll. Instead:
 * - a card near the view builds at once, as before;
 * - while the page is idle and not scrolling, the nearest cards below and above the view build one at a time, so
 *   scrolling reaches editors that already exist;
 * - built editors stay until their total height passes a budget, and then the ones furthest from the view go first.
 */

/**
 * The most diff height, in px (about 19 a line), kept built at once. Every built line costs memory (about 0.1 MB of
 * renderer memory per line on PR #166), so this holds a large PR's diffs, not every file of a huge one.
 */
export const KEEP_BUDGET_PX = 100_000;
/** How long scrolling must have stopped before a card builds ahead: a build mid-scroll would be the hitch itself. */
export const QUIET_MS = 200;
/**
 * The least idle time left in the frame for a build to start; less means the page is busy. Small, since anything
 * animating (a spinner, a blinking avatar) caps idle periods at the frame time left, ~8 ms at 120 Hz.
 */
export const MIN_IDLE_MS = 5;
/** While scrolling goes on, editors over the budget wait for a pause to drop, unless the overshoot passes this. */
export const HARD_CAP = 1.5;
/** How long to wait for a build to finish (its diff folded and measured) before starting the next anyway. */
export const SETTLE_MS = 1000;
/** How often to look again while the page is hidden. */
const HIDDEN_RETRY_MS = 1000;

export interface Span {
  top: number;
  bottom: number;
}

export interface MountTarget {
  /** The card, whose box decides how far it is from the view. */
  el: {getBoundingClientRect(): Span};
  /** Its diff's height in px, measured once built, estimated before. */
  cost: number;
  /** Near the view: built now and never dropped. */
  near: boolean;
  /** Holds something unsaved (a draft): built and never dropped. */
  pinned: boolean;
  /**
   * Changes whenever the diff's text does. A kept editor built for other text is dropped and rebuilt while idle, so
   * a batch of edits doesn't rebuild every kept editor at once; near or pinned ones rebuild at once, as they show.
   */
  content: number;
}

/** What the page offers the scheduler; tests pass a fake. */
export interface MountEnv {
  now(): number;
  /** Runs `run` when the page is next idle; returns a cancel. */
  idle(run: (timeRemaining: () => number) => void): () => void;
  later(run: () => void, ms: number): () => void;
  /** Starts watching the container `el` scrolls in. `view` is its visible span, or null while it's hidden. */
  watch(
    el: MountTarget['el'],
    onScroll: () => void,
  ): {view(): Span | null; stop(): void};
}

interface Slot extends MountTarget {
  built: boolean;
}

interface Ranked {
  id: string;
  slot: Slot;
  /** Px between the card and the view, 0 when it shows. */
  distance: number;
  above: boolean;
}

/** Cards by distance from the view, nearest first; at the same distance, the one below (where reading goes) first. */
export function rankByDistance(
  slots: Iterable<[string, Slot]>,
  view: Span,
): Ranked[] {
  const ranked: Ranked[] = [];

  for (const [id, slot] of slots) {
    const box = slot.el.getBoundingClientRect();
    const above = box.bottom < view.top;
    const distance = above
      ? view.top - box.bottom
      : Math.max(0, box.top - view.bottom);

    ranked.push({id, slot, distance, above});
  }

  return ranked.sort(
    (a, b) => a.distance - b.distance || Number(a.above) - Number(b.above),
  );
}

export class DiffMounts {
  private readonly slots = new Map<string, Slot>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly env: MountEnv;
  private readonly budget: number;
  private watcher: ReturnType<MountEnv['watch']> | null = null;
  private lastScroll = -Infinity;
  private cancel: (() => void) | null = null;
  /** The card built ahead last, until its diff settles. */
  private settling: {id: string; since: number} | null = null;

  constructor(env: MountEnv, budget = KEEP_BUDGET_PX) {
    this.env = env;
    this.budget = budget;
  }

  /** Whether the card's editor is built, for `content` when given: built for older text, it's due a rebuild. */
  isBuilt(id: string, content?: number): boolean {
    const slot = this.slots.get(id);
    if (!slot?.built) return false;

    return content === undefined || slot.content === content;
  }

  subscribe(id: string, listener: () => void): () => void {
    let set = this.listeners.get(id);
    if (!set) this.listeners.set(id, (set = new Set()));
    set.add(listener);

    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(id);
    };
  }

  /** Adds or updates a card that can show a diff. */
  set(id: string, target: MountTarget): void {
    let slot = this.slots.get(id);

    if (!slot) {
      slot = {...target, built: false};
      this.slots.set(id, slot);
      this.watcher ??= this.env.watch(target.el, () => {
        this.lastScroll = this.env.now();
        // Scrolling inside one tall diff changes no card, so nothing else would look again once it stops.
        this.wait(QUIET_MS);
      });
    } else {
      const stale = slot.content !== target.content;
      Object.assign(slot, target);
      if (stale && !slot.near && !slot.pinned) this.mark(id, false);
    }

    // Near or holding a draft, the card shows its diff anyway; marking it built keeps it once it's away.
    if ((slot.near || slot.pinned) && !slot.built) this.mark(id, true);
    this.schedule();
  }

  /** The card can't show a diff any more (folded, gone). */
  remove(id: string): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    this.slots.delete(id);
    if (this.settling?.id === id) this.settling = null;
    this.schedule();
  }

  /** A card's diff finished building: the next one can start. */
  settled(id: string): void {
    if (this.settling?.id !== id) return;
    this.settling = null;
    // It may be waiting out SETTLE_MS for this one: look again now instead.
    this.cancel?.();
    this.cancel = null;
    this.schedule();
  }

  /** Stops watching and building until the next `set`; the page calls it when it goes. */
  stop(): void {
    this.cancel?.();
    this.cancel = null;
    this.watcher?.stop();
    this.watcher = null;
  }

  private mark(id: string, built: boolean) {
    const slot = this.slots.get(id);
    if (!slot || slot.built === built) return;
    slot.built = built;
    for (const listener of this.listeners.get(id) ?? []) listener();
  }

  private schedule() {
    if (this.cancel || !this.watcher) return;
    this.cancel = this.env.idle(timeRemaining => {
      this.cancel = null;
      this.tick(timeRemaining);
    });
  }

  private wait(ms: number) {
    if (this.cancel || !this.watcher) return;
    this.cancel = this.env.later(() => {
      this.cancel = null;
      this.schedule();
    }, ms);
  }

  private tick(timeRemaining: () => number) {
    if (this.slots.size === 0) return;
    const view = this.watcher?.view();
    if (!view) return this.wait(HIDDEN_RETRY_MS);

    const now = this.env.now();
    const ranked = rankByDistance(this.slots, view);
    let kept = 0;
    for (const r of ranked) if (r.slot.built) kept += r.slot.cost;
    const droppable = ranked.filter(
      r => r.slot.built && !r.slot.near && !r.slot.pinned,
    );

    const sinceScroll = now - this.lastScroll;
    const quiet = sinceScroll >= QUIET_MS;

    // Over budget: the furthest editor goes, one a turn, once scrolling pauses (sooner when far over).
    const furthest = droppable.at(-1);

    if (kept > this.budget && furthest) {
      if (!quiet && kept <= this.budget * HARD_CAP)
        return this.wait(QUIET_MS - sinceScroll);
      this.mark(furthest.id, false);

      return this.schedule();
    }

    if (!ranked.some(r => !r.slot.built)) return;
    if (!quiet) return this.wait(QUIET_MS - sinceScroll);
    if (this.settling && now - this.settling.since < SETTLE_MS)
      return this.wait(SETTLE_MS - (now - this.settling.since));
    if (timeRemaining() < MIN_IDLE_MS) return this.schedule();

    for (const next of ranked) {
      if (next.slot.built) continue;

      if (kept + next.slot.cost <= this.budget) {
        this.settling = {id: next.id, since: now};
        this.mark(next.id, true);

        return this.schedule();
      }

      // Make room only by dropping editors further away than this one, and only when dropping all of them would:
      // otherwise it would drop them for nothing. One too big to fit builds when it comes near; try the next.
      const farther = droppable.filter(r => r.distance > next.distance);
      const freeable = farther.reduce((sum, r) => sum + r.slot.cost, 0);

      const victim = farther.at(-1);

      if (victim && kept - freeable + next.slot.cost <= this.budget) {
        this.mark(victim.id, false);

        return this.schedule();
      }
    }
  }
}

/** The browser's idle callbacks and the scroll container the cards are in. */
export function browserMountEnv(
  scrollParent: (el: HTMLElement) => HTMLElement,
): MountEnv {
  return {
    now: () => performance.now(),
    idle: run => {
      const handle = requestIdleCallback(deadline =>
        run(() => deadline.timeRemaining()),
      );

      return () => cancelIdleCallback(handle);
    },
    later: (run, ms) => {
      const handle = setTimeout(run, ms);

      return () => clearTimeout(handle);
    },
    watch: (el, onScroll) => {
      const scroller = scrollParent(el as HTMLElement);
      const page =
        scroller === document.documentElement ||
        scroller === document.scrollingElement;

      const target: EventTarget = page ? window : scroller;

      target.addEventListener('scroll', onScroll, {passive: true});

      return {
        view: () => {
          // Hidden: a background window, or an inactive tab with display:none.
          if (
            document.visibilityState === 'hidden' ||
            scroller.clientHeight === 0
          )
            return null;
          if (page) return {top: 0, bottom: window.innerHeight};
          const box = scroller.getBoundingClientRect();

          return {top: box.top, bottom: box.bottom};
        },
        stop: () => target.removeEventListener('scroll', onScroll),
      };
    },
  };
}
