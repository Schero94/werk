import {
  FACTORY_STEP_KEYS,
  type FactoryStep,
  type FactoryWork,
  type FactoryWorkState,
} from '@n8n-loop/protocol/host-api/factory';

import type {StatusTone} from '@/components/status-dot';

/** The lists in Factory's sidebar, each work in some states. */
export const FACTORY_LISTS = [
  {page: 'inbox', label: 'Needs you', states: ['needs-you']},
  {page: 'running', label: 'Running', states: ['running']},
  {page: 'watching', label: 'Watching', states: ['watching']},
  {page: 'done', label: 'Done', states: ['done', 'failed']},
] as const satisfies readonly {
  page: string;
  label: string;
  states: readonly FactoryWorkState[];
}[];

export type FactoryList = (typeof FACTORY_LISTS)[number]['page'];

/** Which Factory page is open, for which project. */
export type FactoryPage =
  | {page: 'overview'}
  | {page: FactoryList}
  | {page: 'new'}
  | {page: 'work'; id: string; file?: string}
  | {page: 'playbook'; step?: FactoryStep}
  | {page: 'responsibilities'}
  | {page: 'memory'}
  | {page: 'mistakes'}
  | {page: 'settings'};

export interface FactoryLocation {
  projectId: string | null;
  at: FactoryPage;
}

const LISTS: readonly string[] = FACTORY_LISTS.map(l => l.page);

export function isFactoryLocation(v: unknown): v is FactoryLocation | null {
  if (v === null) return true;
  if (typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (o.projectId !== null && typeof o.projectId !== 'string') return false;
  const at = o.at as Record<string, unknown> | null;
  if (!at || typeof at !== 'object') return false;
  if (typeof at.page === 'string' && LISTS.includes(at.page)) return true;

  switch (at.page) {
    case 'overview':
    case 'new':
    case 'responsibilities':
    case 'memory':
    case 'mistakes':
    case 'settings':
      return true;
    case 'work':
      return (
        typeof at.id === 'string' &&
        (at.file === undefined || typeof at.file === 'string')
      );
    case 'playbook':
      return (
        at.step === undefined ||
        FACTORY_STEP_KEYS.includes(at.step as FactoryStep)
      );
    default:
      return false;
  }
}

export const WORK_STATE: Record<
  FactoryWorkState,
  {tone: StatusTone; label: string}
> = {
  'needs-you': {tone: 'warn', label: 'Needs you'},
  running: {tone: 'warn', label: 'Running'},
  watching: {tone: 'good', label: 'Watching'},
  done: {tone: 'good', label: 'Done'},
  failed: {tone: 'bad', label: 'Failed'},
};

export function listOf(work: FactoryWork): FactoryList {
  return (
    FACTORY_LISTS.find(l =>
      (l.states as readonly FactoryWorkState[]).includes(work.state),
    )?.page ?? 'running'
  );
}
