import type {SourceInput} from '@shared/inputs';
import type {Project, ProjectIcon, ThreadSummary} from '@shared/types';
import {CircleAlertIcon} from 'lucide-react';
import {type FormEvent, useState} from 'react';

import {EmptyStateButton} from '@/components/empty-state';
import {Field, FieldLabel} from '@/components/field';
import {
  ChevronDownIcon,
  FolderIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from '@/components/icons';
import {InfoHint} from '@/components/info-hint';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {
  Page,
  PageActions,
  PageBody,
  PageDescription,
  PageForm,
  PageHeader,
  PageTitle,
} from '@/components/page';
import {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Input} from '@/components/ui/input';
import {McpPanel} from '@/features/mcp';
import {SkillsPanel} from '@/features/skills';
import {ipcErrorMessage} from '@/lib/ipc-error';

import {ProjectIconPicker} from './project-icon';
import {PROJECT_TABS, type ProjectTabId} from './project-tabs';
import {ADDABLE_KINDS, draftName, SourceIcon, sourceDetail} from './sources';
import {ThreadList} from './thread-list';

interface Draft {
  input: SourceInput;
  name: string;
  problem: string | null;
}

const keyOf = (a: SourceInput) => `${a.kind}:${a.path}`;

/** Creates a project, or edits one when `project` is given. Editing uses the settings layout and `tab`. */
export function ProjectPage({
  project,
  threads = [],
  tab = 'threads',
  onClose,
}: {
  project?: Project;
  /** The project's threads, most recently updated first. */
  threads?: ThreadSummary[];
  tab?: ProjectTabId;
  onClose: () => void;
}) {
  const [name, setName] = useState(project?.name ?? '');
  const [icon, setIcon] = useState<ProjectIcon | null>(project?.icon ?? null);
  const [warnShared, setWarnShared] = useState(
    project?.warnSharedCommits ?? false,
  );

  const [memoryOn, setMemoryOn] = useState(!project?.memoryOff);

  const [drafts, setDrafts] = useState<Draft[]>(
    project?.sources.map(a => ({
      input: {id: a.id, kind: a.kind, path: a.path},
      name: a.name,
      problem: a.problem,
    })) ?? [],
  );

  const [error, setError] = useState<string | null>(null);
  const firstFolder = drafts.find(d => d.input.kind === 'folder');
  const folderCount = drafts.filter(d => d.input.kind === 'folder').length;

  const add = (inputs: SourceInput[]) =>
    setDrafts(current => {
      const seen = new Set(current.map(d => keyOf(d.input)));
      const fresh = inputs.filter(i => !seen.has(keyOf(i)));

      return [
        ...current,
        ...fresh.map(input => ({input, name: draftName(input), problem: null})),
      ];
    });

  const save = async () => {
    if (!firstFolder) return setError('Add at least one folder.');

    try {
      const input = {
        name: name.trim(),
        sources: drafts.map(d => d.input),
        icon,
        warnSharedCommits: warnShared,
        memoryOff: !memoryOn,
      };

      if (project) await window.rokura.updateProject(project.id, input);
      else await window.rokura.createProject(input);
      onClose();
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  };

  const remove = async () => {
    if (
      !project ||
      !confirm(
        `Delete "${project.name}" and all of its threads? Nothing on disk is touched.`,
      )
    )
      return;
    await window.rokura.deleteProject(project.id);
    onClose();
  };

  const fields = (
    <>
      <Field>
        <FieldLabel htmlFor="project-name">Name</FieldLabel>
        <div className="flex items-center gap-2">
          <ProjectIconPicker value={icon} onChange={setIcon} />
          <Input
            id="project-name"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder={drafts[0]?.name ?? 'My project'}
            autoFocus={!project}
          />
        </div>
      </Field>

      <Field>
        <FieldLabel>Folders</FieldLabel>
        <FolderList
          drafts={drafts}
          firstFolder={firstFolder}
          folderCount={folderCount}
          onAdd={add}
          onRemove={draft =>
            setDrafts(current => current.filter(x => x !== draft))
          }
        />
        {drafts.length > 0 && <AddMenu className="self-start" onAdd={add} />}
      </Field>

      {error && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </>
  );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save();
  };

  if (!project) {
    return (
      <Page onKeyDown={e => e.key === 'Escape' && onClose()}>
        <PageForm onSubmit={onSubmit}>
          <PageHeader>
            <PageTitle>New project</PageTitle>
            <PageDescription>
              Roku reads and changes files only inside the folders you add.
            </PageDescription>
          </PageHeader>
          {fields}
          <PageActions>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Create project</Button>
          </PageActions>
        </PageForm>
      </Page>
    );
  }

  const current = PROJECT_TABS.find(t => t.id === tab)!;

  return (
    <Page wide onKeyDown={e => e.key === 'Escape' && onClose()}>
      <PageBody key={tab}>
        <PageHeader>
          <PageTitle>{current.label}</PageTitle>
          <PageDescription>{current.blurb}</PageDescription>
        </PageHeader>

        {tab === 'threads' ? (
          <ThreadList
            threads={threads}
            onOpen={id => {
              void window.rokura.openThread(id);
              onClose();
            }}
            onNew={() => {
              void window.rokura.newThread(project.id);
              onClose();
            }}
          />
        ) : tab === 'mcp' ? (
          <McpPanel projectId={project.id} />
        ) : tab === 'skills' ? (
          <SkillsPanel projectId={project.id} />
        ) : (
          <>
            <PageForm onSubmit={onSubmit}>
              <SettingsGroup>
                <SettingsGroupHead>
                  <SettingsGroupTitle>Name and icon</SettingsGroupTitle>
                  <InfoHint>Shown in the sidebar and the title bar.</InfoHint>
                </SettingsGroupHead>
                <SettingsCard>
                  <ItemRow className="hover:bg-transparent">
                    <ItemMain>
                      <ProjectIconPicker value={icon} onChange={setIcon} />
                      <Input
                        id="project-name"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder={drafts[0]?.name ?? 'My project'}
                      />
                    </ItemMain>
                  </ItemRow>
                </SettingsCard>
              </SettingsGroup>

              <SettingsGroup>
                <SettingsGroupHead>
                  <SettingsGroupTitle>Folders</SettingsGroupTitle>
                  <SettingsCount>{drafts.length}</SettingsCount>
                  <InfoHint>
                    Roku reads and changes files only inside these. Commands run
                    in the first one.
                  </InfoHint>
                  <span className="flex-1" />
                  {drafts.length > 0 && <AddMenu onAdd={add} />}
                </SettingsGroupHead>
                <FolderList
                  drafts={drafts}
                  firstFolder={firstFolder}
                  folderCount={folderCount}
                  onAdd={add}
                  onRemove={draft =>
                    setDrafts(current => current.filter(x => x !== draft))
                  }
                />
              </SettingsGroup>

              <SettingsGroup>
                <SettingsGroupHead>
                  <SettingsGroupTitle>Commits</SettingsGroupTitle>
                  <InfoHint>
                    Threads working in the same checkout can change the same
                    files. A commit takes only its own thread's edits to those
                    files, whenever they can be told apart.
                  </InfoHint>
                </SettingsGroupHead>
                <SettingsCard>
                  <ItemRow className="hover:bg-transparent">
                    <label className="flex cursor-pointer items-center gap-3">
                      <ItemText>
                        <ItemName>
                          Warn about files other threads changed
                        </ItemName>
                        <span className="text-pretty type-caption text-muted-ink">
                          Before committing, list them and ask whether to commit
                          only this thread's edits, include everything, or leave
                          them out.
                        </span>
                      </ItemText>
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-(--color-ink)"
                        checked={warnShared}
                        onChange={e => setWarnShared(e.target.checked)}
                      />
                    </label>
                  </ItemRow>
                </SettingsCard>
              </SettingsGroup>

              <SettingsGroup>
                <SettingsGroupHead>
                  <SettingsGroupTitle>Memory</SettingsGroupTitle>
                </SettingsGroupHead>
                <SettingsCard>
                  <ItemRow className="hover:bg-transparent">
                    <label className="flex cursor-pointer items-center gap-3">
                      <ItemText>
                        <ItemName>Use long-term memory</ItemName>
                        <span className="text-pretty type-caption text-muted-ink">
                          Threads see what was remembered in earlier ones, and
                          suggest new facts to keep. Off keeps this project's
                          threads out of memory entirely.
                        </span>
                      </ItemText>
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-(--color-ink)"
                        checked={memoryOn}
                        onChange={e => setMemoryOn(e.target.checked)}
                      />
                    </label>
                  </ItemRow>
                </SettingsCard>
              </SettingsGroup>

              {error && (
                <Alert variant="destructive">
                  <CircleAlertIcon />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <PageActions>
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit">Save</Button>
              </PageActions>
            </PageForm>
            <DeleteProjectSection
              name={project.name}
              onDelete={() => void remove()}
            />
          </>
        )}
      </PageBody>
    </Page>
  );
}

function FolderList({
  drafts,
  firstFolder,
  folderCount,
  onAdd,
  onRemove,
}: {
  drafts: Draft[];
  firstFolder: Draft | undefined;
  folderCount: number;
  onAdd: (inputs: SourceInput[]) => void;
  onRemove: (draft: Draft) => void;
}) {
  if (drafts.length === 0) {
    return (
      <SettingsCard>
        <EmptyStateButton
          icon={<FolderIcon size={16} />}
          title="Choose a folder"
          detail="You can add more than one."
          onClick={async () => onAdd(await ADDABLE_KINDS[0]!.pick())}
        />
      </SettingsCard>
    );
  }

  return (
    <SettingsCard>
      {drafts.map(d => (
        <ItemRow key={keyOf(d.input)}>
          <ItemMain>
            <ItemIcon>
              <SourceIcon kind={d.input.kind} size={16} />
            </ItemIcon>
            <ItemText>
              <span className="flex min-w-0 items-center gap-2">
                <ItemName>{d.name}</ItemName>
                {d === firstFolder && folderCount > 1 && (
                  <span className="shrink-0 type-caption font-normal text-muted-ink">
                    default for commands
                  </span>
                )}
                {d.problem && (
                  <span
                    className="shrink-0 type-caption text-warning-ink"
                    title={d.problem}
                  >
                    unavailable
                  </span>
                )}
              </span>
              <ItemDetail title={sourceDetail(d.input)}>
                {sourceDetail(d.input)}
              </ItemDetail>
            </ItemText>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title="Remove"
              onClick={() => onRemove(d)}
            >
              <XIcon size={13} />
            </Button>
          </ItemMain>
        </ItemRow>
      ))}
    </SettingsCard>
  );
}

function DeleteProjectSection({
  name,
  onDelete,
}: {
  name: string;
  onDelete: () => void;
}) {
  return (
    <SettingsGroup className="border-t border-hairline-soft pt-6">
      <SettingsGroupHead>
        <SettingsGroupTitle>Delete project</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard className="ring-destructive/25">
        <ItemRow className="hover:bg-transparent">
          <ItemMain>
            <ItemIcon className="bg-destructive/10 text-destructive">
              <TrashIcon size={16} />
            </ItemIcon>
            <ItemText>
              <ItemName>Delete this project</ItemName>
              <span className="text-pretty type-caption text-muted-ink">
                Removes "{name}" and all of its threads. Nothing on disk is
                touched.
              </span>
            </ItemText>
            <Button type="button" variant="destructive" onClick={onDelete}>
              Delete project
            </Button>
          </ItemMain>
        </ItemRow>
      </SettingsCard>
    </SettingsGroup>
  );
}

function AddMenu({
  onAdd,
  className,
}: {
  onAdd: (inputs: SourceInput[]) => void;
  className?: string;
}) {
  if (ADDABLE_KINDS.length === 1) {
    const only = ADDABLE_KINDS[0]!;

    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={className}
        onClick={async () => onAdd(await only.pick())}
      >
        <PlusIcon size={13} />
        Add {only.label.replace('…', '').toLowerCase()}
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={className}
          />
        }
      >
        <PlusIcon size={13} />
        Add
        <ChevronDownIcon size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {ADDABLE_KINDS.map(k => (
          <DropdownMenuItem
            key={k.kind}
            onClick={async () => onAdd(await k.pick())}
          >
            <SourceIcon kind={k.kind} size={13} />
            {k.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
