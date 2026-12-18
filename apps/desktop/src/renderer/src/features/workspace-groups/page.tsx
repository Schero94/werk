import type {
  Project,
  Workspace,
  WorkspaceGroup,
  LinearIssue,
  Worktree,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  GitBranch,
  MessageSquare,
  Plus,
  ChevronRight,
  Folder,
  Ellipsis,
  Pencil,
  Trash2,
} from 'lucide-react';
import {useState} from 'react';

import {Page, PageHeader, PageTitle, PageDescription} from '@/components/page';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {Input} from '@/components/ui/input';
import {Tabs, TabsList, TabsTrigger, TabsContent} from '@/components/ui/tabs';
import {Textarea} from '@/components/ui/textarea';
import {ProjectMemory} from '@/features/memory/memory-page';
import {requestNewWorktree} from '@/features/sidebar/new-worktree-request';
import {groupPlaces, sidebarThreads} from '@/features/sidebar/project-places';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {showNotice} from '@/lib/notify';

import {CatchUp} from './catch-up';
import {DeleteProject} from './delete-project';
import {GroupLinear} from './linear';
import {
  assignWorktree,
  defaultGroup,
  openGroupPage,
  selectGroup,
  useWorkspaceGroup,
} from './state';
import {ProjectTickets} from './tickets';
import {useProjectLinear} from './use-project-linear';

interface Props {
  project: Project;
  workspace: Workspace;
  create: boolean;
}

export function GroupPage(props: Props): React.ReactNode {
  const group = useWorkspaceGroup(props.project);

  return (
    <Details key={props.project.id + ':' + group.id} {...props} group={group} />
  );
}

const row =
  'flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-floor-hover';

const section =
  'divide-y divide-hairline-soft rounded-xl border border-hairline-soft';

function failed(err: unknown) {
  showNotice({tone: 'error', title: ipcErrorMessage(err)});
}

function Details({
  project,
  workspace,
  group,
  create,
}: Props & {group: WorkspaceGroup}) {
  const [action, setAction] = useState<'edit' | 'delete'>();
  const [moving, setMoving] = useState(false);
  const [active, setActive] = useState<Worktree>();
  const [issue, setIssue] = useState<LinearIssue>();
  const [notes, setNotes] = useState(group.notes);
  const [all, setAll] = useState(false);
  const {visibleWorktrees: trees, visibleThreads: threads} = groupPlaces(
    project,
    sidebarThreads(workspace.threads, project.id),
    group,
  );

  const close = () => openGroupPage(project.id);
  const groups = [
    project.groups?.find(g => g.id === 'default') ?? defaultGroup,
    ...(project.groups ?? []).filter(g => g.id !== 'default'),
  ];

  function go(id: string) {
    setAll(false);
    selectGroup(project.id, id);
    close();
  }

  function newTree() {
    if (!requestNewWorktree(project.id))
      failed(
        'Open the sidebar and select a Git workspace to create a worktree.',
      );
  }

  const worktrees = (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">Worktrees</h3>
        <Button
          size="sm"
          variant="outline"
          disabled={trees.length === project.worktrees.length}
          onClick={() => setMoving(true)}
        >
          Move existing
        </Button>
        <Button size="sm" onClick={newTree}>
          <Plus />
          New worktree
        </Button>
      </div>
      <div className={section}>
        {trees.length === 0 && (
          <p className="p-4 text-muted-ink">
            Create a worktree or move one here from another project.
          </p>
        )}
        {trees.map(tree => {
          const count = threads.filter(t => t.worktreeId === tree.id).length;

          return (
            <button
              key={tree.id}
              className={row}
              onClick={() => setActive(tree)}
            >
              <GitBranch size={15} />
              <span className="flex-1 truncate">{tree.name}</span>
              <span className="type-caption text-muted-ink">
                {count} {count === 1 ? 'thread' : 'threads'}
              </span>
              <ChevronRight size={14} />
            </button>
          );
        })}
      </div>
    </section>
  );

  const linearView = useProjectLinear(project, group, workspace.threads);
  const linear = (compact: boolean) => (
    <GroupLinear
      view={linearView}
      project={project}
      group={group}
      compact={compact}
      linkedThreads={
        new Map(
          threads.flatMap(t =>
            t.issue?.id ? [[t.issue.id, t.id] as const] : [],
          ),
        )
      }
      onStart={setIssue}
    />
  );

  return (
    <Page wide className="type-body text-ink">
      <div className="mb-5 flex items-center justify-between">
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          <Folder />
          All projects
        </Button>
        {all && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => openGroupPage(project.id, true)}
          >
            <Plus />
            New project
          </Button>
        )}
        {!all && group.id !== 'default' && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Project actions"
              render={<Button variant="ghost" size="icon-sm" />}
            >
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setAction('edit')}>
                <Pencil size={14} />
                Edit project
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setAction('delete')}
              >
                <Trash2 size={14} />
                Delete project…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {all ? (
        <>
          <PageTitle>Projects</PageTitle>
          {groups.map(g => (
            <button key={g.id} className={row} onClick={() => go(g.id)}>
              <Folder size={15} />
              <span className="flex-1 truncate">{g.name}</span>
              <ChevronRight size={14} />
            </button>
          ))}
        </>
      ) : (
        <>
          <PageHeader>
            <PageTitle className="min-w-0 wrap-anywhere">
              {group.name}
            </PageTitle>
            {group.description && (
              <PageDescription className="whitespace-pre-wrap break-words text-muted-ink">
                {group.description}
              </PageDescription>
            )}
          </PageHeader>
          <Tabs defaultValue="Overview" className="gap-6">
            <TabsList
              variant="line"
              className="max-w-full overflow-x-auto"
              aria-label="Project sections"
            >
              {[
                'Overview',
                'Linear',
                'Worktrees',
                'Threads',
                'Memory',
                'Resources',
              ].map(tab => (
                <TabsTrigger value={tab} key={tab}>
                  {tab}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="Overview" keepMounted className="space-y-5">
              <CatchUp
                projectId={project.id}
                group={group}
                threads={threads}
                trees={trees}
              />
              <ProjectTickets
                onStart={setIssue}
                view={linearView}
                key={JSON.stringify([
                  group.issueIds,
                  group.linearProjectIds,
                  group.notes,
                  group.description,
                ])}
                projectId={project.id}
                group={group}
                threads={threads}
              />
              {!group.issueIds.length &&
                !group.linearProjectIds.length &&
                linear(true)}
            </TabsContent>
            <TabsContent value="Linear">{linear(false)}</TabsContent>
            <TabsContent value="Worktrees">{worktrees}</TabsContent>
            <TabsContent value="Threads">
              <ThreadRows threads={threads} />
            </TabsContent>
            <TabsContent value="Memory">
              {project.memoryOff ? (
                <p className="text-muted-ink">
                  Memory is off for this workspace. Enable it in Workspace
                  settings to use project memory.
                </p>
              ) : (
                <ProjectMemory
                  workspaceId={project.id}
                  groupId={group.id}
                  threads={workspace.threads}
                  projects={workspace.projects}
                />
              )}
            </TabsContent>
            <TabsContent value="Resources" className="space-y-3">
              <label htmlFor="group-notes">Project notes</label>
              <Textarea
                id="group-notes"
                maxLength={100000}
                className="mt-2 min-h-44"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Add notes, links, or references…"
              />
              <Button
                disabled={notes === group.notes}
                onClick={() =>
                  void host
                    .saveWorkspaceGroup(project.id, {...group, notes})
                    .catch(failed)
                }
              >
                Save notes
              </Button>
            </TabsContent>
          </Tabs>
        </>
      )}
      {action === 'delete' && (
        <DeleteProject
          projectId={project.id}
          groupId={group.id}
          onClose={() => setAction(undefined)}
        />
      )}
      {(create || action === 'edit') && (
        <ProjectForm
          editing={action === 'edit' ? group : undefined}
          project={project}
          groups={groups}
          onClose={() => {
            if (create) close();
            else setAction(undefined);
          }}
          onCreated={go}
        />
      )}
      {moving && (
        <MoveWorktrees
          project={project}
          group={group}
          trees={project.worktrees.filter(t => !trees.includes(t))}
          onClose={() => setMoving(false)}
        />
      )}
      {active && (
        <Dialog open onOpenChange={() => setActive(undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{active.name}</DialogTitle>
              <DialogDescription>Threads in this worktree</DialogDescription>
            </DialogHeader>
            <ThreadRows
              threads={threads.filter(t => t.worktreeId === active.id)}
            />
            <DialogFooter>
              {group.id !== 'default' && (
                <Button
                  variant="outline"
                  onClick={() =>
                    void assignWorktree(project.id, 'default', active.id)
                      .then(() => setActive(undefined))
                      .catch(failed)
                  }
                >
                  Move to Default project
                </Button>
              )}
              <Button
                onClick={() =>
                  void host.newThread(project.id, active.id, active.placement)
                }
              >
                New thread
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {issue && (
        <StartWork
          project={project}
          group={group}
          issue={issue}
          onClose={() => setIssue(undefined)}
        />
      )}
    </Page>
  );
}

function ThreadRows({threads}: {threads: ThreadSummary[]}) {
  return (
    <div className={section}>
      {!threads.length && <p className="p-4 text-muted-ink">No threads yet.</p>}
      {threads.map(t => (
        <button
          key={t.id}
          className={row}
          onClick={() => void host.openThread(t.id)}
        >
          <MessageSquare size={14} />
          <span className="truncate">{t.title}</span>
        </button>
      ))}
    </div>
  );
}

function ProjectForm({
  editing,
  project,
  groups,
  onClose,
  onCreated,
}: {
  project: Project;
  editing?: WorkspaceGroup;
  groups: WorkspaceGroup[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [saving, setSaving] = useState(false);
  const duplicate = groups.some(
    g =>
      g.id !== editing?.id &&
      g.name.toLowerCase() === name.trim().toLowerCase(),
  );

  async function save() {
    if (duplicate || !name.trim() || saving) return;
    const id = editing?.id ?? crypto.randomUUID();
    setSaving(true);

    try {
      await host.saveWorkspaceGroup(
        project.id,
        {
          ...(editing ?? defaultGroup),
          id,
          name: name.trim(),
          description: description.trim(),
        },
        editing ? 'edit' : 'create',
      );

      if (editing) onClose();
      else onCreated(id);
    } catch (err) {
      failed(err);
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={next => {
        if (!next && !saving) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit project' : 'New project'}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={e => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor="group-name" className="space-y-2">
            Project name
            <Input
              id="group-name"
              autoFocus
              required
              maxLength={200}
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Review agent improvements"
            />
          </label>
          {duplicate && (
            <p className="text-danger">This project name is already in use.</p>
          )}
          <label htmlFor="group-description" className="space-y-2">
            Description (optional)
            <Textarea
              id="group-description"
              maxLength={10000}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="What do you want to achieve?"
            />
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || duplicate || !name.trim()}
            >
              {editing ? 'Save changes' : 'Create project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MoveWorktrees({
  project,
  group,
  trees,
  onClose,
}: {
  project: Project;
  group: WorkspaceGroup;
  trees: Worktree[];
  onClose: () => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  return (
    <Dialog
      open
      onOpenChange={next => {
        if (!next && !saving) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move worktrees to {group.name}</DialogTitle>
          <DialogDescription>
            All threads in each selected worktree move with it. Files and
            branches do not change.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-72 overflow-auto">
          {trees.map(t => (
            <label key={t.id} className={row}>
              <input
                type="checkbox"
                checked={ids.includes(t.id)}
                onChange={e =>
                  setIds(
                    e.target.checked
                      ? [...ids, t.id]
                      : ids.filter(id => id !== t.id),
                  )
                }
              />
              <span className="truncate">{t.name}</span>
              <span className="ml-auto truncate text-muted-ink">
                {project.groups?.find(g => g.worktreeIds.includes(t.id))
                  ?.name ?? defaultGroup.name}
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button
            disabled={!ids.length || saving}
            onClick={() => {
              setSaving(true);
              void host
                .moveWorktreesToGroup(project.id, group.id, ids)
                .then(onClose)
                .catch((err: unknown) => {
                  setSaving(false);
                  failed(err);
                });
            }}
          >
            Move to project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StartWork({
  project,
  group,
  issue,
  onClose,
}: {
  project: Project;
  group: WorkspaceGroup;
  issue: LinearIssue;
  onClose: () => void;
}) {
  const [branch, setBranch] = useState(issue.id.toLowerCase());
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    let created = false;

    try {
      const fresh = await host.validateProjectTicket(
        project.id,
        group.id,
        issue.id,
      );

      if (fresh.title !== issue.title)
        throw new Error('Ticket changed. Refresh and review again.');
      const result = await host.createWorktree(project.id, {
        branch: branch.trim(),
      });

      if (!result.worktreeId) throw new Error(result.message);
      created = true;
      if (group.id !== 'default')
        await assignWorktree(project.id, group.id, result.worktreeId);
      const id = await host.createReviewThread(
        project.id,
        result.worktreeId,
        (issue.id + ' ' + issue.title).slice(0, 200),
      );

      await host.setThreadIssue(id, issue.id);
    } catch (err) {
      if (created)
        showNotice({
          tone: 'error',
          title: 'Worktree created, but setup was incomplete',
          lines: [ipcErrorMessage(err)],
        });
      else failed(err);
    } finally {
      setBusy(false);
      if (created) onClose();
    }
  }

  return (
    <Dialog
      open
      onOpenChange={next => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Start work</DialogTitle>
          <DialogDescription>
            {issue.id} · {issue.title}
          </DialogDescription>
        </DialogHeader>
        <label htmlFor="group-branch">
          New branch from the current checkout
          <Input
            id="group-branch"
            value={branch}
            onChange={e => setBranch(e.target.value)}
          />
        </label>
        <DialogFooter>
          <Button
            disabled={!branch.trim() || busy}
            onClick={() => void start()}
          >
            Create worktree and thread
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
