import type {SkillInfo} from '@n8n-loop/protocol';
import {CircleAlertIcon, SearchIcon} from 'lucide-react';
import {useState} from 'react';

import {EmptyState} from '@/components/empty-state';
import {ChevronRightIcon} from '@/components/icons';
import {ItemDetail, ItemName, ItemRow, ItemText} from '@/components/item-row';
import {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Input} from '@/components/ui/input';
import {cn} from '@/lib/utils';

import {useSkills} from './use-skills';

const list = (folders: string[]) =>
  folders.length > 1
    ? `${folders.slice(0, -1).join(', ')} or ${folders.at(-1)}`
    : (folders[0] ?? '');

const matches = (s: SkillInfo, query: string) =>
  !query ||
  s.name.toLowerCase().includes(query) ||
  s.description.toLowerCase().includes(query);

/** The project folder a skill was found in (`ai/.agents/skills` → `ai`), or null for a single folder. */
function topFolder(location: string): string | null {
  const first = location.split(/[/\\]/)[0] ?? '';
  if (!first || first.startsWith('.') || first === '~') return null;

  return first;
}

/** Skills by the project folder they were found in. One group, unlabeled, when they share a folder. */
function byTopFolder(skills: SkillInfo[]): [string | null, SkillInfo[]][] {
  const groups = new Map<string | null, SkillInfo[]>();

  for (const skill of skills) {
    const folder = topFolder(skill.location);
    groups.set(folder, [...(groups.get(folder) ?? []), skill]);
  }

  const named = [...groups.keys()].filter(folder => folder !== null);
  const sorted = (list: SkillInfo[]) =>
    [...list].sort((a, b) => a.name.localeCompare(b.name));

  if (named.length < 2) return [[null, sorted(skills)]];

  return [...groups.entries()]
    .sort(([a], [b]) => (a ?? '\uffff').localeCompare(b ?? '\uffff'))
    .map(([folder, group]) => [folder, sorted(group)]);
}

/** The skills found for a project, or the global ones when `projectId` is null. Read-only for now. */
export function SkillsPanel({projectId}: {projectId: string | null}) {
  const {view, error} = useSkills(projectId);
  const [query, setQuery] = useState('');
  if (!view) return null;

  const q = query.trim().toLowerCase();
  const shown = view.skills.filter(s => matches(s, q));
  const globalSkills = shown.filter(s => s.scope === 'global');
  const projectSkills = shown.filter(s => s.scope === 'project');
  // Written by the agent for this project, kept by the app; one in the project's folders of the same name hides one.
  const learned = shown.filter(
    s =>
      s.scope === 'learned' &&
      !view.skills.some(o => o.scope === 'project' && o.name === s.name),
  );

  // Shipped with the app; one of the same name in the home or project folder replaces it.
  const builtIn = shown.filter(
    s =>
      s.scope === 'app' &&
      !view.skills.some(o => o.scope !== 'app' && o.name === s.name),
  );

  const mine = projectId ? projectSkills : globalSkills;
  const mineTotal = view.skills.filter(
    s => s.scope === (projectId ? 'project' : 'global'),
  ).length;

  const folders = projectId ? view.projectFolders : view.globalFolders;

  return (
    <>
      <SettingsGroup>
        <SettingsGroupHead className="items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <SettingsGroupTitle>
              {projectId ? 'Workspace skills' : 'Skills'}{' '}
              <SettingsCount>{mine.length}</SettingsCount>
            </SettingsGroupTitle>
            <SettingsGroupHint>
              {projectId
                ? `Found in ${list(folders)} inside this workspace's folders.`
                : `Found in ${list(folders)}. Every workspace sees these.`}
            </SettingsGroupHint>
          </div>
          {view.skills.length > 0 && (
            <div className="relative w-56">
              <SearchIcon
                size={13}
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-ink"
              />
              <Input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search skills"
                aria-label="Search skills"
                className="h-8 pl-8"
                spellCheck={false}
              />
            </div>
          )}
        </SettingsGroupHead>
        <SettingsCard>
          {mineTotal === 0 ? (
            <EmptyState
              title="No skills yet"
              detail={
                <>
                  A skill is a folder with a SKILL.md file. Put one in{' '}
                  {folders[0]}
                  {projectId ? ' in this workspace' : ''} and it shows up here.
                </>
              }
            />
          ) : mine.length === 0 ? (
            <p className="py-4 type-small text-muted-ink">
              No skills match “{query.trim()}”.
            </p>
          ) : (
            <SkillList skills={mine} />
          )}
        </SettingsCard>
      </SettingsGroup>

      {projectId && learned.length > 0 && (
        <SettingsGroup>
          <SettingsGroupHead>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <SettingsGroupTitle>
                Learned by n8n Loop{' '}
                <SettingsCount>{learned.length}</SettingsCount>
              </SettingsGroupTitle>
              <SettingsGroupHint>
                Written and improved by the agent as it works in this workspace,
                kept by n8n Loop rather than in the repository.
              </SettingsGroupHint>
            </div>
          </SettingsGroupHead>
          <SettingsCard>
            <SkillList skills={learned} />
          </SettingsCard>
        </SettingsGroup>
      )}

      {projectId && globalSkills.length > 0 && (
        <SettingsGroup>
          <SettingsGroupHead>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <SettingsGroupTitle>
                From your home folder{' '}
                <SettingsCount>{globalSkills.length}</SettingsCount>
              </SettingsGroupTitle>
              <SettingsGroupHint>
                Skills every workspace sees, found in {list(view.globalFolders)}
                .
              </SettingsGroupHint>
            </div>
          </SettingsGroupHead>
          <SettingsCard>
            <SkillList skills={globalSkills} />
          </SettingsCard>
        </SettingsGroup>
      )}

      {builtIn.length > 0 && (
        <SettingsGroup>
          <SettingsGroupHead>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <SettingsGroupTitle>
                Built in <SettingsCount>{builtIn.length}</SettingsCount>
              </SettingsGroupTitle>
              <SettingsGroupHint>
                Shipped with n8n Loop. A skill of the same name in your skills
                folders replaces one.
              </SettingsGroupHint>
            </div>
          </SettingsGroupHead>
          <SettingsCard>
            <SkillList skills={builtIn} />
          </SettingsCard>
        </SettingsGroup>
      )}

      {[
        ...view.problems.map(p => `${p.file}: ${p.error}`),
        ...(error ? [error] : []),
      ].map(message => (
        <Alert key={message} variant="destructive">
          <CircleAlertIcon />
          <AlertDescription className="whitespace-pre-wrap">
            {message}
          </AlertDescription>
        </Alert>
      ))}
    </>
  );
}

function SkillList({skills}: {skills: SkillInfo[]}) {
  return byTopFolder(skills).map(([folder, group]) => {
    const locations = new Set(group.map(s => s.location));

    return (
      <div
        key={folder ?? 'skills'}
        className="[&+&]:border-t [&+&]:border-hairline-soft"
      >
        {folder && (
          <div className="flex items-center gap-1.5 pt-4 pb-1">
            <span className="type-caption font-semibold text-ink">
              {folder}
            </span>
            <SettingsCount>{group.length}</SettingsCount>
          </div>
        )}
        {group.map(s => (
          <SkillRow
            key={s.file}
            skill={s}
            showLocation={locations.size > 1}
            location={folder ? s.location.slice(folder.length + 1) : s.location}
          />
        ))}
      </div>
    );
  });
}

function SkillRow({
  skill: s,
  showLocation,
  location,
}: {
  skill: SkillInfo;
  showLocation: boolean;
  location: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <ItemRow className="gap-0 border-hairline-soft p-0 hover:bg-transparent [&+&]:border-t">
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2.5 py-3.5 text-left"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        <ChevronRightIcon
          size={12}
          className={cn(
            'shrink-0 text-muted-ink transition-transform duration-(--duration-fast)',
            open && 'rotate-90',
          )}
        />
        <ItemText>
          <span className="flex min-w-0 items-center gap-2">
            <ItemName title={s.name}>{s.name}</ItemName>
            {showLocation && (
              <span className="shrink-0 type-caption text-muted-ink">
                {location}
              </span>
            )}
          </span>
          {!open && <ItemDetail>{s.description}</ItemDetail>}
        </ItemText>
      </button>

      {open && (
        <div className="flex flex-col gap-3 pb-4 pl-[22px]">
          <p className="type-caption text-pretty text-body-strong">
            {s.description}
          </p>
          {s.preview && (
            <pre className="max-h-64 overflow-auto rounded-(--radius-control) bg-surface px-3 py-2 whitespace-pre-wrap font-mono text-[11px] text-muted-ink">
              {s.preview}
            </pre>
          )}
        </div>
      )}
    </ItemRow>
  );
}
