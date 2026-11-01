// xterm loads on first use rather than with the app: most sessions never show a terminal.
import {type ComponentProps, lazy, Suspense} from 'react';

import type {CommandTerminal as CommandTerminalImpl} from './command-terminal';
import type {TerminalView as TerminalViewImpl} from './terminal-view';

const LazyCommand = lazy(() =>
  import('./command-terminal').then(m => ({default: m.CommandTerminal})),
);

const LazyView = lazy(() =>
  import('./terminal-view').then(m => ({default: m.TerminalView})),
);

export function CommandTerminal(
  props: ComponentProps<typeof CommandTerminalImpl>,
) {
  return (
    <Suspense fallback={<div className="h-10 w-full" />}>
      <LazyCommand {...props} />
    </Suspense>
  );
}

export function TerminalView(props: ComponentProps<typeof TerminalViewImpl>) {
  return (
    <Suspense fallback={null}>
      <LazyView {...props} />
    </Suspense>
  );
}
