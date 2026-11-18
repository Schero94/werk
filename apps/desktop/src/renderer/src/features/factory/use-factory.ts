import type {
  FactoryFolder,
  FactoryView,
} from '@n8n-loop/protocol/host-api/factory';
import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

/**
 * Every project's Factory settings and work, kept current. Work's state comes partly from its thread, so a workspace
 * change (a thread starting, stopping or waiting) reads it again too.
 */
export function useFactory(): FactoryView | null {
  const [view, setView] = useState<FactoryView | null>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          void host
            .listFactory()
            .then(v => live && setView(v))
            .catch((err: unknown) => console.error(err)),
        150,
      );
    };

    refresh();
    const offs = [
      host.onFactoryChanged(refresh),
      host.onWorkspaceChanged(refresh),
    ];

    return () => {
      live = false;
      clearTimeout(timer);
      for (const off of offs) off();
    };
  }, []);

  return view;
}

/** A project's `.factory/` folder, read again when Factory changes or `key` does. */
export function useFactoryFolder(
  projectId: string | null,
  key: unknown,
): FactoryFolder | null {
  const [folder, setFolder] = useState<FactoryFolder | null>(null);

  useEffect(() => {
    if (!projectId) return setFolder(null);
    let live = true;
    const read = () =>
      void host
        .factoryFolder(projectId)
        .then(f => live && setFolder(f))
        .catch((err: unknown) => console.error(err));

    read();
    const off = host.onFactoryChanged(read);

    return () => {
      live = false;
      off();
    };
  }, [projectId, key]);

  return folder;
}
