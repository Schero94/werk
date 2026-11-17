import {
  FACTORY_STEPS,
  type FactoryFolder,
  type FactoryView,
} from '@n8n-loop/protocol/host-api/factory';
import type {Project} from '@n8n-loop/protocol/host-api/types';
import {
  BookOpenIcon,
  CircleCheckIcon,
  EyeIcon,
  InboxIcon,
  LoaderIcon,
  OctagonAlertIcon,
  PlusIcon,
  SlidersHorizontalIcon,
} from 'lucide-react';
import type {ReactNode} from 'react';

import {ChipSelect} from '@/components/chip-select';
import {ProjectGlyph} from '@/features/projects';
import {SidebarNav, SidebarSection} from '@/features/sidebar/sidebar-parts';
import {cn} from '@/lib/utils';

import {FACTORY_LISTS, type FactoryLocation, listOf} from './factory-view';

const LIST_ICON = {
  inbox: <InboxIcon size={14} />,
  running: <LoaderIcon size={14} />,
  watching: <EyeIcon size={14} />,
  done: <CircleCheckIcon size={14} />,
};

/** Factory's sidebar: the project it's for, its work by what it needs, then its steps and what it keeps in `.factory/`. */
export function FactoryNav({
  projects,
  view,
  folder,
  at,
  onGo,
}: {
  projects: readonly Project[];
  view: FactoryView | null;
  folder: FactoryFolder | null;
  at: FactoryLocation;
  onGo: (next: FactoryLocation) => void;
}): ReactNode {
  const projectId = at.projectId;
  const on = view?.settings.find(s => s.projectId === projectId)?.enabled;
  const work = (view?.work ?? []).filter(w => w.projectId === projectId);
  const current =
    at.at.page === 'work'
      ? (() => {
          const id = at.at.id;
          const w = work.find(x => x.id === id);

          return w ? listOf(w) : null;
        })()
      : at.at.page;

  const go = (page: FactoryLocation['at']) => onGo({projectId, at: page});

  const item = (
    key: string,
    page: FactoryLocation['at'],
    icon: ReactNode,
    label: string,
    count?: number,
    attention = false,
  ) => (
    <SidebarNav
      key={key}
      active={current === key}
      aria-current={current === key ? 'page' : undefined}
      onClick={() => go(page)}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 && (
        <span
          className={cn(
            'shrink-0 type-caption text-muted-soft tabular-nums',
            attention &&
              'inline-flex h-5 min-w-5 items-center justify-center rounded-(--radius-pill) bg-primary px-1.5 font-medium text-primary-foreground',
          )}
        >
          {count}
        </span>
      )}
    </SidebarNav>
  );

  const project = projects.find(p => p.id === projectId);

  return (
    <>
      <div className="px-1 pb-2">
        <ChipSelect
          label={project?.name ?? 'Pick a project'}
          icon={project && <ProjectGlyph icon={project.icon} size={13} />}
          value={projectId ?? ''}
          onValueChange={id => onGo({projectId: id, at: {page: 'inbox'}})}
          options={projects.map(p => ({
            value: p.id,
            label: p.name,
            icon: <ProjectGlyph icon={p.icon} size={13} />,
          }))}
        />
      </div>

      {on && (
        <>
          <div className="flex flex-col gap-0.5">
            {item('new', {page: 'new'}, <PlusIcon size={14} />, 'New work')}
          </div>
          <SidebarSection className="mt-4">Work</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {FACTORY_LISTS.map(l =>
              item(
                l.page,
                {page: l.page},
                LIST_ICON[l.page],
                l.label,
                work.filter(w => listOf(w) === l.page).length,
                l.page === 'inbox',
              ),
            )}
          </div>

          <SidebarSection className="mt-5">Steps</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {FACTORY_STEPS.map((s, i) => {
              const kit = folder?.steps.find(k => k.step === s.key);

              return (
                <SidebarNav
                  key={s.key}
                  active={at.at.page === 'step' && at.at.step === s.key}
                  onClick={() => go({page: 'step', step: s.key})}
                >
                  <span className="w-3.5 shrink-0 text-center type-caption text-muted-soft tabular-nums">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                  {!!kit?.skills.length && (
                    <span className="shrink-0 type-caption text-muted-soft tabular-nums">
                      {kit.skills.length}
                    </span>
                  )}
                </SidebarNav>
              );
            })}
          </div>

          <SidebarSection className="mt-5">Kept in .factory/</SidebarSection>
          <div className="flex flex-col gap-0.5">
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
