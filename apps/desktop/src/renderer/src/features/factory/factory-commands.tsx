import type {FactoryView} from '@n8n-loop/protocol/host-api/factory';
import {
  CheckIcon,
  FactoryIcon,
  GitBranchIcon,
  MessageSquareIcon,
  PlusIcon,
} from 'lucide-react';

import {StatusDot} from '@/components/status-dot';
import type {PaletteCommand} from '@/features/command-palette/command-palette';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

import {type FactoryLocation, listOf, WORK_STATE} from './factory-view';

/** Factory's rows in the Cmd+K palette: start work, jump to any piece of work, and act on the one that's open. */
export function factoryCommands(a: {
  view: FactoryView | null;
  /** Where Factory is, or would open: its project is the current one. */
  at: FactoryLocation;
  /** Set while Factory's page is in front. */
  open: boolean;
  projectName: (id: string) => string | undefined;
  go: (next: FactoryLocation) => void;
  openThread: (id: string) => void;
}): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  const projectId = a.at.projectId;
  const on =
    projectId !== null &&
    (a.view?.settings.some(s => s.projectId === projectId && s.enabled) ??
      false);

  const work = a.view?.work ?? [];

  if (on)
    out.push({
      id: 'factory:new',
      group: 'Factory',
      label: 'New Factory work…',
      icon: <PlusIcon />,
      keywords: 'factory goal task start',
      meta: a.projectName(projectId),
      run: () => a.go({projectId, at: {page: 'new'}}),
    });

  if (!a.open)
    out.push({
      id: 'factory:open',
      group: 'Factory',
      label: on ? 'Open Factory' : 'Set up Factory for this project',
      icon: <FactoryIcon />,
      keywords: 'factory inbox',
      run: () => a.go({projectId, at: {page: on ? 'overview' : 'settings'}}),
    });

  if (work.length)
    out.push({
      id: 'factory:work',
      group: 'Factory',
      label: 'Go to Factory work…',
      icon: <FactoryIcon />,
      keywords: 'factory work goal',
      placeholder: 'Find work…',
      items: () =>
        [...work]
          .sort((x, y) => y.updatedAt - x.updatedAt)
          .map(w => ({
            id: w.id,
            group: WORK_STATE[w.state].label,
            label: w.title,
            icon: <StatusDot tone={WORK_STATE[w.state].tone} />,
            keywords: `${w.branch} ${w.goal}`,
            meta: a.projectName(w.projectId),
            run: () =>
              a.go({projectId: w.projectId, at: {page: 'work', id: w.id}}),
          })),
    });

  // The open piece of work.
  const at = a.at.at;
  const current =
    a.open && at.page === 'work' ? work.find(w => w.id === at.id) : undefined;

  if (current) {
    if (current.askKind === 'spec' || current.askKind === 'merge') {
      const id = current.id;
      out.push({
        id: 'factory:approve',
        group: 'This work',
        label: current.askKind === 'spec' ? 'Approve the spec' : 'Merge it',
        icon: <CheckIcon />,
        run: () =>
          void host
            .answerFactoryWork(id, {approve: true})
            .catch((err: unknown) => notify(ipcErrorMessage(err), 'error')),
      });
    }

    if (current.askKind === 'stopped')
      out.push({
        id: 'factory:go-on',
        group: 'This work',
        label: 'Let it go on',
        icon: <CheckIcon />,
        run: () =>
          void host
            .answerFactoryWork(current.id, {approve: true})
            .catch((err: unknown) => notify(ipcErrorMessage(err), 'error')),
      });

    if (current.threadId) {
      const threadId = current.threadId;
      out.push({
        id: 'factory:thread',
        group: 'This work',
        label:
          current.askKind === 'question'
            ? `Answer: ${current.ask ?? 'it needs you'}`
            : 'Open its thread',
        icon: <MessageSquareIcon />,
        run: () => a.openThread(threadId),
      });
    }

    out.push({
      id: 'factory:branch',
      group: 'This work',
      label: 'Copy branch name',
      icon: <GitBranchIcon />,
      meta: current.branch,
      run: () => void navigator.clipboard.writeText(current.branch),
    });

    out.push({
      id: 'factory:id',
      group: 'This work',
      label: 'Copy run id',
      icon: <FactoryIcon />,
      meta: current.id,
      run: () => void navigator.clipboard.writeText(current.id),
    });

    if (current.files.length)
      out.push({
        id: 'factory:file',
        group: 'This work',
        label: 'Open a file from its folder…',
        icon: <FactoryIcon />,
        placeholder: `.factory/work/${current.slug}/`,
        items: () =>
          current.files.map(f => ({
            id: f.path,
            group: 'Files',
            label: f.path,
            labelClassName: 'font-mono',
            run: () =>
              a.go({
                projectId: current.projectId,
                at: {page: 'work', id: current.id, file: f.path},
              }),
          })),
      });
    out.push({
      id: 'factory:back',
      group: 'This work',
      label: 'Back to the list',
      icon: <FactoryIcon />,
      run: () =>
        a.go({projectId: current.projectId, at: {page: listOf(current)}}),
    });
  }

  return out;
}
