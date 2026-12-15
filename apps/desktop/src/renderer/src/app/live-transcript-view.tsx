import {
  type ComponentProps,
  isValidElement,
  memo,
  useLayoutEffect,
  useMemo,
} from 'react';

import {TranscriptView} from '@/features/transcript';

import {type TranscriptStore, useLiveTranscript} from './transcript-store';

type ViewProps = ComponentProps<typeof TranscriptView>;

type Props = Omit<
  ViewProps,
  'items' | 'running' | 'modelStatus' | 'turnStartedAt'
> & {
  store: TranscriptStore;
};

/**
 * The transcript view, fed straight from the live store so it alone re-renders as a reply streams in.
 *
 * Everything else the app pushes (the workspace, settings, git status) re-renders the shell around it with new
 * callbacks and objects that mean the same as before. Rendering a long transcript again for those took most of a
 * thread switch, so it only renders when something it shows changed: callbacks reach the latest ones through stable
 * forwarders, and objects and elements are compared by what's in them.
 */
export function LiveTranscriptView({store, ...props}: Props) {
  const {items, running, modelStatus, turnStartedAt} = useLiveTranscript(store);
  const steady = useSteadyCallbacks(props);

  return (
    <SteadyTranscriptView
      {...steady}
      items={items}
      running={running}
      modelStatus={modelStatus}
      turnStartedAt={turnStartedAt}
    />
  );
}

const SteadyTranscriptView = memo(TranscriptView, (a, b) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

  for (const key of keys)
    if (!alike(a[key as keyof ViewProps], b[key as keyof ViewProps], 4))
      return false;

  return true;
});

type Fn = (...args: unknown[]) => unknown;

/**
 * The props with each callback, at the top or one object down (e.g. `keyFix.save`), swapped for one that keeps its
 * identity and calls the latest. One that comes or goes still does, since some hide buttons by being absent.
 */
function createSteadyStore<P extends object>() {
  let latest: P | undefined;
  const forwarders = new Map<string, Fn>();

  return {
    update(next: P) {
      latest = next;
    },
    forward(path: [string] | [string, string]): Fn {
      const id = path.join('.');
      let fn = forwarders.get(id);

      if (!fn) {
        fn = (...args) => {
          let target: unknown = latest;
          for (const k of path)
            target = (target as Record<string, unknown> | undefined)?.[k];

          return typeof target === 'function'
            ? (target as Fn)(...args)
            : undefined;
        };

        forwarders.set(id, fn);
      }

      return fn;
    },
  };
}

function useSteadyCallbacks<P extends object>(props: P): P {
  const store = useMemo(() => createSteadyStore<P>(), []);

  useLayoutEffect(() => {
    store.update(props);
  });

  const forward = store.forward;

  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'function') out[key] = forward([key]);
    else if (isPlainObject(value)) {
      const inner: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value))
        inner[k] = typeof v === 'function' ? forward([key, k]) : v;
      out[key] = inner;
    } else out[key] = value;
  }

  return out as P;
}

/**
 * Whether two prop values show the same: callbacks always are (the top ones forward to the latest; deeper ones, like a
 * bot peer's face, draw from what's beside them, which is compared), arrays, plain objects and elements when what's in
 * them is, `depth` levels down; anything else by identity.
 */
function alike(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'function' && typeof b === 'function') return true;
  if (depth === 0) return false;

  if (isValidElement(a) && isValidElement(b))
    return (
      a.type === b.type && a.key === b.key && alike(a.props, b.props, depth - 1)
    );

  if (Array.isArray(a) && Array.isArray(b))
    return (
      a.length === b.length && a.every((x, i) => alike(x, b[i], depth - 1))
    );

  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;

  return ka.every(k => k in b && alike(a[k], b[k], depth - 1));
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' &&
  v !== null &&
  !isValidElement(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
