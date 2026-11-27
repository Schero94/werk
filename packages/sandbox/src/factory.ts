import {LocalSandbox} from './local-sandbox.ts';
import type {
  IsolationMode,
  LocalSandboxOptions,
  Mount,
  Sandbox,
} from './types.ts';

/** What a host asks for when a thread needs somewhere to run: its folders, network and optional isolation override. */
export interface SandboxRequest {
  mounts: readonly Mount[];
  allowNetwork: LocalSandboxOptions['allowNetwork'];
  isolation?: IsolationMode;
}

/**
 * Makes the sandbox a thread runs in. The host only knows this seam: the desktop app uses seatbelt where it can, tests
 * and non-macOS CI run without OS isolation, and a cloud host would plug in its own (a Linux backend, a container).
 */
export type SandboxFactory = (req: SandboxRequest) => Sandbox;

/** Sandboxes on this machine. `auto` uses seatbelt when it's available; `none` runs commands unisolated. */
export function localSandboxes(
  defaultIsolation: IsolationMode = 'auto',
): SandboxFactory {
  return ({mounts, allowNetwork, isolation}) =>
    new LocalSandbox({
      mounts: mounts.map(m => ({name: m.name, path: m.path})),
      allowNetwork,
      isolation:
        defaultIsolation === 'none' ? 'none' : (isolation ?? defaultIsolation),
    });
}
