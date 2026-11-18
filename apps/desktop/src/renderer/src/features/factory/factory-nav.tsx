import type {FactoryView} from '@n8n-loop/protocol/host-api/factory';
import {
  BookOpenIcon,
  LayoutDashboardIcon,
  ListChecksIcon,
  OctagonAlertIcon,
  PlusIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
} from 'lucide-react';
import type {ReactNode} from 'react';

import {SidebarNav, SidebarSection} from '@/features/sidebar/sidebar-parts';
import {cn} from '@/lib/utils';

import {type FactoryLocation} from './factory-view';

/** Which sidebar row a page belongs to: work and its lists all live under Overview. */
function rowOf(at: FactoryLocation['at']): string {
  switch (at.page) {
    case 'new':
    case 'responsibilities':
    case 'playbook':
    case 'memory':
    case 'mistakes':
    case 'settings':
      return at.page;
    default:
      return 'overview';
  }
}

/**
 * Factory's sidebar. Overview is across every project: what's happening and what needs you. The rest is how Factory
 * works (its playbook, what it remembers, what it got wrong); those pages name their project themselves.
 */
export function FactoryNav({
  view,
  at,
  onGo,
}: {
  view: FactoryView | null;
  at: FactoryLocation;
  onGo: (next: FactoryLocation) => void;
}): ReactNode {
  const projectId = at.projectId;
  const anyOn = view?.settings.some(s => s.enabled) ?? false;
  const waiting = (view?.work ?? []).filter(
    w => w.state === 'needs-you',
  ).length;

  const current = rowOf(at.at);

  const item = (
    key: string,
    page: FactoryLocation['at'],
    icon: ReactNode,
    label: string,
    count = 0,
  ) => (
    <SidebarNav
      key={key}
      active={current === key}
      aria-current={current === key ? 'page' : undefined}
      onClick={() => onGo({projectId, at: page})}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count > 0 && (
        <span
          className={cn(
            'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-(--radius-pill) bg-primary px-1.5 type-caption font-medium text-primary-foreground tabular-nums',
          )}
        >
          {count}
        </span>
      )}
    </SidebarNav>
  );

  return (
    <>
      {anyOn && (
        <>
          <div className="flex flex-col gap-0.5">
            {item(
              'overview',
              {page: 'overview'},
              <LayoutDashboardIcon size={14} />,
              'Overview',
              waiting,
            )}
            {item('new', {page: 'new'}, <PlusIcon size={14} />, 'New work')}
            {item(
              'responsibilities',
              {page: 'responsibilities'},
              <ShieldCheckIcon size={14} />,
              'Responsibilities',
            )}
          </div>

          <SidebarSection className="mt-5">How it works</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {item(
              'playbook',
              {page: 'playbook'},
              <ListChecksIcon size={14} />,
              'Playbook',
            )}
            {item(
              'memory',
              {page: 'memory'},
              <BookOpenIcon size={14} />,
              'Memory',
            )}
            {item(
              'mistakes',
              {page: 'mistakes'},
              <OctagonAlertIcon size={14} />,
              'Mistakes',
            )}
          </div>
        </>
      )}

      <div className="mt-5 flex flex-col gap-0.5">
        {item(
          'settings',
          {page: 'settings'},
          <SlidersHorizontalIcon size={14} />,
          'Settings',
        )}
      </div>
    </>
  );
}
