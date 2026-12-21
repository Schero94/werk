import type {
  LinearIssue,
  Project,
  WorkspaceGroup,
} from '@n8n-werk/protocol/host-api/types';
import {
  Check,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  GitBranch,
  Link2,
  Plus,
  Search,
  Settings2,
  Unlink,
} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {statusKind} from '@/features/issues/issue-link';
import {IssueChip, StatusIcon} from '@/features/issues/linear';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {showNotice} from '@/lib/notify';
import {viewState} from '@/lib/view-state';

import {type LinearData, type Link} from './linear-data';
import {LinkDrawer, ProjectMark} from './linear-drawer';
import {currentIssueId} from './linear-links';
import type {LinearView} from './use-project-linear';

interface GroupLinearProps {
  view: LinearView;
  project: Project;
  group: WorkspaceGroup;
  compact: boolean;
  linkedThreads: Map<string, string>;
  onStart: (issue: LinearIssue) => void;
}

const DIRECT = 'direct';

function removedCount(
  group: WorkspaceGroup,
  data: LinearData | undefined,
  remove?: Link,
) {
  if (!remove || !data) return;
  const isProject = remove.field === 'linearProjectIds';
  const remaining = new Set([
    ...group.issueIds
      .filter(id => isProject || id !== remove.id)
      .map(id => currentIssueId(data, id)),
    ...data.projects
      .filter(p => !isProject || p.id !== remove.id)
      .flatMap(p => p.issueIds ?? []),
  ]);

  return data.issues.filter(t => !remaining.has(t.id)).length;
}

function AutoStatus({
  project,
  group,
}: Pick<GroupLinearProps, 'project' | 'group'>) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-hairline-soft px-3 py-2.5">
      <Switch
        className="mt-0.5"
        aria-label="Automatically update Linear ticket status"
        checked={group.autoLinearStatus !== false}
        onCheckedChange={autoLinearStatus =>
          void host
            .saveWorkspaceGroup(project.id, {...group, autoLinearStatus})
            .catch((err: unknown) =>
              showNotice({tone: 'error', title: ipcErrorMessage(err)}),
            )
        }
      />
      <span className="min-w-0">
        <span className="block font-medium">
          Automatically update Linear ticket status
        </span>
        <span className="block type-caption text-muted-ink">
          Moves a ticket to In Progress when an agent starts work on it, and to
          In Review when its pull request opens. Stopping an agent does not move
          the ticket back.
        </span>
      </span>
    </div>
  );
}

export function GroupLinear(props: GroupLinearProps): ReactNode {
  const {project, group, compact} = props;
  const [drawer, setDrawer] = useState<'All' | 'Tickets'>();
  const [remove, setRemove] = useState<Link>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const projects = group.linearProjectIds.length;
  const direct = group.issueIds.length;
  const linked = projects + direct > 0;
  const {
    links: data,
    checking,
    refresh,
    warning,
    error: loadError,
  } = props.view;

  const isProject = remove?.field === 'linearProjectIds';
  const lost = removedCount(group, data, remove);

  function ask(link: Link) {
    setError('');
    setRemove(link);
  }

  async function unlink() {
    if (!remove) return;
    setSaving(true);

    try {
      await host.saveWorkspaceGroup(project.id, {
        ...group,
        [remove.field]: group[remove.field].filter(id => id !== remove.id),
      });

      setRemove(undefined);
      setDrawer(undefined);
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-4 type-body text-ink">
      <div className="flex flex-wrap items-center gap-2">
        {compact ? (
          <span className="text-muted-ink">
            Optional: link tickets or a Linear project
          </span>
        ) : (
          <>
            <Link2 size={17} />
            <h3 className="text-base font-semibold">Linked sources</h3>
            <span className="type-caption text-muted-ink">
              {projects} {projects === 1 ? 'project' : 'projects'} · {direct}{' '}
              direct {direct === 1 ? 'ticket' : 'tickets'}
            </span>
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          {linked && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Refresh Linear"
              disabled={checking}
              onClick={refresh}
            >
              <RefreshCw className={checking ? 'animate-spin' : undefined} />
            </Button>
          )}
          <Button
            size="sm"
            variant={compact ? 'outline' : 'default'}
            onClick={() => setDrawer('All')}
          >
            {linked ? <Settings2 /> : <Plus />}
            {linked ? 'Manage links' : 'Link from Linear'}
          </Button>
        </div>
      </div>
      {!compact && <AutoStatus project={project} group={group} />}
      {checking && !data && (
        <output className="type-caption text-muted-ink">Loading Linear…</output>
      )}
      {warning && (
        <output className="type-caption text-warning-ink">{warning}</output>
      )}
      {loadError && (
        <p role="alert" className="text-danger">
          {loadError}
        </p>
      )}
      {!linked && !compact && (
        <p className="text-muted-ink">
          Link a Linear project to include its tickets, or choose individual
          tickets. This won’t create worktrees.
        </p>
      )}
      {data && (
        <SourceList
          {...props}
          data={data}
          ask={ask}
          addTicket={() => setDrawer('Tickets')}
        />
      )}
      {drawer && (
        <LinkDrawer
          projectId={project.id}
          group={group}
          linked={data}
          initial={drawer}
          ask={ask}
          close={() => setDrawer(undefined)}
        />
      )}
      {remove && (
        <Dialog
          open
          onOpenChange={v => {
            if (!v && !saving) setRemove(undefined);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {isProject ? 'Disconnect' : 'Unlink'} {remove.label}?
              </DialogTitle>
              <DialogDescription>
                {lost !== undefined && (
                  <>
                    {lost === 0
                      ? 'Other links keep these tickets visible.'
                      : lost +
                        ' ' +
                        (lost === 1 ? 'ticket will' : 'tickets will') +
                        ' leave this list.'}{' '}
                  </>
                )}
                Linear data, worktrees, threads and memories stay unchanged.
              </DialogDescription>
            </DialogHeader>
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={saving}
                onClick={() => setRemove(undefined)}
              >
                Cancel
              </Button>
              <Button disabled={saving} onClick={() => void unlink()}>
                {isProject ? 'Disconnect' : 'Unlink'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

function Actions({link, ask}: {link: Link; ask: (link: Link) => void}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={'Actions for ' + link.label}
        render={<Button variant="ghost" size="icon-xs" />}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => ask(link)}>
          <Unlink size={14} />
          {link.field === 'issueIds' ? 'Unlink ticket' : 'Disconnect project'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SourceList({
  project,
  group,
  data,
  ask,
  addTicket,
  view,
  linkedThreads,
  onStart,
}: GroupLinearProps & {
  data: LinearData;
  ask: (link: Link) => void;
  addTicket: () => void;
}) {
  const key = 'linear.' + project.id + '.' + group.id;
  const ids = [...group.linearProjectIds, DIRECT];
  // The host starts work only on tickets the plan marks ready.
  const ready = new Set(
    view.plan?.tickets.filter(t => t.state === 'ready').map(t => t.issue.id),
  );

  const [expanded, setExpanded] = useState<string[]>(() => {
    const last = viewState.get(key);
    if (last === '') return [];
    if (typeof last === 'string' && ids.includes(last)) return [last];

    return [ids[0] ?? DIRECT];
  });

  const [query, setQuery] = useState('');
  const [hide, setHide] = useState(false);
  const q = query.trim().toLowerCase();
  const [folded, setFolded] = useState<string[]>([]);
  // A direct link is shown by its current ID and unlinked by the stored one.
  const stored = new Map(
    group.issueIds.map(id => [currentIssueId(data, id), id]),
  );

  const sources = [
    ...data.projects.map(p => ({
      id: p.id,
      name: p.name,
      ids: p.issueIds ?? [],
    })),
    {id: DIRECT, name: 'Linked directly', ids: [...stored.keys()]},
  ];

  const lookup = new Map(data.issues.map(t => [t.id, t]));
  const visible = sources
    .map(p => {
      const all = p.ids.flatMap(id => lookup.get(id) ?? []);
      const items = all.filter(
        t =>
          (!hide || statusKind(t.status) !== 'done') &&
          (!q ||
            [p.name, t.id, t.title].some(s => s.toLowerCase().includes(q))),
      );

      return {...p, all, items};
    })
    .filter(p => !q || p.items.length);

  const isOpen = (id: string) =>
    q ? !folded.includes(id) : expanded.includes(id);

  const allOpen = visible.every(p => isOpen(p.id));

  function toggleAll() {
    if (q) {
      setFolded(allOpen ? ids : []);

      return;
    }

    setExpanded(allOpen ? [] : ids);
    if (allOpen) viewState.set(key, '');
  }

  function toggle(id: string) {
    if (q) {
      setFolded(isOpen(id) ? [...folded, id] : folded.filter(i => i !== id));

      return;
    }

    const next = isOpen(id)
      ? expanded.filter(i => i !== id)
      : [...expanded, id];

    setExpanded(next);
    viewState.set(key, next.at(-1) ?? '');
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1">
          <Search
            className="absolute left-2.5 top-2 text-muted-ink"
            size={15}
          />
          <Input
            type="search"
            aria-label="Search linked tickets"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setFolded([]);
            }}
            className="pl-8"
            placeholder="Search linked tickets or projects…"
          />
        </div>
        <Button
          size="sm"
          variant={hide ? 'secondary' : 'ghost'}
          aria-pressed={hide}
          onClick={() => setHide(!hide)}
        >
          {hide && <Check />}Hide completed
        </Button>
        <Button
          size="sm"
          disabled={!visible.length}
          variant="ghost"
          onClick={toggleAll}
        >
          {allOpen ? 'Collapse all' : 'Expand all'}
        </Button>
      </div>
      {!visible.length && (
        <p className="text-muted-ink">No tickets match these filters.</p>
      )}
      {visible.map(p => {
        const done = p.all.filter(t => statusKind(t.status) === 'done').length;
        const open = isOpen(p.id);
        const manual = p.id === DIRECT;

        return (
          <section key={p.id}>
            <div className="flex items-center gap-2 rounded-lg bg-surface-card px-2 py-1">
              <button
                aria-expanded={open}
                onClick={() => toggle(p.id)}
                className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left font-medium"
              >
                <ChevronDown size={14} className={open ? '' : '-rotate-90'} />
                {manual ? <Link2 size={15} /> : <ProjectMark id={p.id} />}
                <span className="truncate">{p.name}</span>
                <span className="type-caption text-muted-ink">
                  {p.items.length}
                </span>
              </button>
              {manual ? (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Link a ticket"
                  onClick={addTicket}
                >
                  <Plus />
                </Button>
              ) : (
                <>
                  <span className="type-caption text-muted-ink">
                    {done} of {p.all.length} done
                  </span>
                  <progress
                    className="h-1 w-14 overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-surface-strong [&::-webkit-progress-value]:bg-success-ink"
                    aria-label={p.name + ' progress'}
                    max={p.all.length || 1}
                    value={done}
                  />
                  <Actions
                    link={{id: p.id, label: p.name, field: 'linearProjectIds'}}
                    ask={ask}
                  />
                </>
              )}
            </div>
            {open && (
              <div className="divide-y divide-hairline-soft">
                {!p.items.length && (
                  <p className="p-3 text-muted-ink">
                    {p.all.length
                      ? 'All tickets are complete.'
                      : 'No tickets linked here.'}
                  </p>
                )}
                {p.items.map(issue => (
                  <TicketRow
                    key={issue.id}
                    issue={issue}
                    thread={linkedThreads.get(issue.id)}
                    ready={ready.has(issue.id)}
                    onStart={onStart}
                  >
                    {manual && (
                      <Actions
                        link={{
                          field: 'issueIds',
                          id: stored.get(issue.id) ?? issue.id,
                          label: issue.id,
                        }}
                        ask={ask}
                      />
                    )}
                  </TicketRow>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function TicketRow({
  issue,
  thread,
  ready,
  onStart,
  children,
}: {
  issue: LinearIssue;
  thread?: string;
  ready: boolean;
  onStart: (issue: LinearIssue) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const kind = statusKind(issue.status);

  return (
    <div>
      <div className="flex items-center gap-2 rounded-md px-2 hover:bg-floor-hover">
        <button
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
        >
          <StatusIcon status={issue.status} size={14} />
          <span className="font-mono text-[11px] text-muted-ink">
            {issue.id}
          </span>
          <span
            className={
              open
                ? 'min-w-0 flex-1 font-medium wrap-anywhere'
                : 'min-w-0 flex-1 truncate font-medium'
            }
            title={issue.title}
          >
            {issue.title}
          </span>
          {thread && <GitBranch size={14} className="text-muted-ink" />}
          <span
            className={
              'w-20 truncate text-right type-caption ' +
              (kind === 'blocked' ? 'text-warning-ink' : 'text-muted-ink')
            }
          >
            {issue.status.name}
          </span>
          <ChevronRight size={13} className={open ? 'rotate-90' : ''} />
        </button>
        {children}
      </div>
      {open && (
        <div className="ml-9 mr-2 space-y-2 pb-3">
          {(issue.assignee || issue.priority) && (
            <p className="type-caption text-muted-ink">
              {[issue.assignee, issue.priority].filter(Boolean).join(' · ')}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <IssueChip id={issue.id} issue={issue} showStatus={false} />
            {thread ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => void host.openThread(thread)}
              >
                Open thread
              </Button>
            ) : (
              ready && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onStart(issue)}
                >
                  Start work
                </Button>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
