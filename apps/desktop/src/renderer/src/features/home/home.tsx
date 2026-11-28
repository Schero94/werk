import type {McpRequest, McpServerStatus} from '@n8n-loop/protocol';
import type {
  Placement,
  Project,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowRightIcon,
  ChevronDownIcon,
  GitBranchIcon,
  GitForkIcon,
  PlugIcon,
} from 'lucide-react';
import {useContext, useEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';

import {
  BranchIcon,
  CheckIcon,
  ComposeIcon,
  FolderIcon,
  PlusIcon,
} from '@/components/icons';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Logo} from '@/components/logo';
import {Mascot} from '@/components/mascot';
import {
  Page,
  PageActions,
  PageBody,
  PageDescription,
  PageHeader,
  PageTitle,
} from '@/components/page';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {StatusDot} from '@/components/status-dot';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {menuMetaClass} from '@/components/ui/menu-styles';
import {McpLogo} from '@/features/mcp';
import {useMcpCatalog} from '@/features/mcp/use-mcp-catalog';
import {useMcpView} from '@/features/mcp/use-mcp-view';
import {ProjectGlyph} from '@/features/projects';
import {ThreadStatusMark} from '@/features/sidebar/thread-row';
import {cachedWorktreeStatus} from '@/features/sidebar/use-worktree-status';
import {host, local} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {subscribeTheme} from '@/lib/theme';
import {cn} from '@/lib/utils';

import {BackdropHostContext} from './backdrop-host';

interface Step {
  title: string;
  detail: string;
  icon: typeof FolderIcon;
}

const DESCRIBE: Step = {
  title: 'Describe a task',
  detail: 'Say what you want done, in plain language.',
  icon: ComposeIcon,
};

/** On this computer: n8n Loop works in folders you pick. */
const LOCAL_INTRO = {
  title: 'Start with a folder.',
  description:
    'n8n Loop reads and edits code only inside the folders you give it.',
  steps: [
    {
      title: 'Add folders',
      detail: 'Choose the folders n8n Loop can read and edit.',
      icon: FolderIcon,
    },
    DESCRIBE,
    {
      title: 'Review the changes',
      detail: 'Look over what n8n Loop changed before you keep it.',
      icon: CheckIcon,
    },
  ] satisfies Step[],
};

/** On a cloud host: each thread clones a repository into its own sandbox, and nothing runs on this device. */
const CLOUD_INTRO = {
  title: 'Start with a repository.',
  description:
    'Each thread works on its own copy of your repository in a cloud sandbox, so nothing runs on this device.',
  steps: [
    {
      title: 'Add a repository',
      detail: 'Paste its git URL. Private ones need a git token in settings.',
      icon: BranchIcon,
    },
    DESCRIBE,
    {
      title: 'Review, then push',
      detail:
        'n8n Loop commits on a branch of its own. Look it over before you push it.',
      icon: CheckIcon,
    },
  ] satisfies Step[],
};

export function Welcome({onCreateProject}: {onCreateProject: () => void}) {
  const intro = local() ? LOCAL_INTRO : CLOUD_INTRO;

  return (
    <Page>
      <PageBody>
        <PageHeader>
          <Logo size={80} animated className="mb-2" />
          <PageTitle>{intro.title}</PageTitle>
          <PageDescription>{intro.description}</PageDescription>
        </PageHeader>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>How it works</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {intro.steps.map(({title, detail, icon: Icon}) => (
              <ItemRow key={title}>
                <ItemMain>
                  <ItemIcon>
                    <Icon size={16} />
                  </ItemIcon>
                  <ItemText>
                    <ItemName>{title}</ItemName>
                    <ItemDetail>{detail}</ItemDetail>
                  </ItemText>
                </ItemMain>
              </ItemRow>
            ))}
          </SettingsCard>
        </SettingsGroup>

        <PageActions>
          <Button onClick={onCreateProject}>
            <PlusIcon size={13} />
            New workspace
          </Button>
        </PageActions>
      </PageBody>
    </Page>
  );
}

export function StartError({
  error,
  source,
  card,
  standalone,
  onOpenSettings,
  onEditProject,
}: {
  error: string;
  /** Replaces the plain alert, e.g. the API key card that fixes the error in place. */
  card?: ReactNode;
  /** The card says it all and has the only way out, e.g. deleting a broken worktree: no heading, no settings or project button. */
  standalone?: boolean;
  source: 'project' | 'settings' | 'cloud' | null;
  onOpenSettings: () => void;
  onEditProject: () => void;
}) {
  return (
    // Laid out like the new thread greeting, so a setup gap reads as a step, not a crash.
    <div className="relative isolate flex min-h-full w-full animate-[rise-in_300ms_var(--ease-out)] flex-col items-center justify-center gap-5 px-6 py-10 text-center">
      <PixelDither />
      <Mascot size={88} expression="worried" />
      {standalone ? (
        card
      ) : (
        <>
          <div className="flex max-w-[440px] flex-col gap-1.5">
            <h1 className="text-[20px] leading-tight font-normal text-ink">
              Almost ready to build
            </h1>
            {!card && <p className="type-small text-muted-ink">{error}</p>}
          </div>
          {card && <div className="w-full max-w-[560px] text-left">{card}</div>}
        </>
      )}
      {standalone ? null : source === 'project' ? (
        <Button
          onClick={onEditProject}
          className="bg-ink font-medium text-surface hover:bg-ink/85 hover:text-surface"
        >
          Edit workspace
          <ArrowRightIcon />
        </Button>
      ) : (
        <Button
          onClick={onOpenSettings}
          className="bg-ink font-medium text-surface hover:bg-ink/85 hover:text-surface"
        >
          Open settings
          <ArrowRightIcon />
        </Button>
      )}
    </div>
  );
}

const RECENT_LIMIT = 5;
const TOOLS_LIMIT = 5;
const SUGGESTED_LIMIT = 3;

/**
 * The project's threads that need you or just finished, if any; nothing when it has threads but none of those (the
 * sidebar lists them); and the MCP tools the agent can use when it has no threads yet.
 */
function StartingPoints({
  threads,
  hasThreads,
  onOpenThread,
  onOpenMcpSettings,
}: {
  threads: ThreadSummary[];
  /** The project has threads, even if none are listed. */
  hasThreads: boolean;
  onOpenThread: (threadId: string) => void;
  onOpenMcpSettings: () => void;
}) {
  if (threads.length > 0)
    return (
      <ListSection label="Needs attention">
        {threads.map(t => (
          <ListRow key={t.id} onClick={() => onOpenThread(t.id)}>
            <span className="flex-1 truncate text-ink">
              {t.title || 'Untitled thread'}
            </span>
            <ThreadStatusMark thread={t} />
            <span className="shrink-0 text-muted-ink tabular-nums">
              {relativeTime(t.updatedAt)}
            </span>
          </ListRow>
        ))}
      </ListSection>
    );

  if (hasThreads) return null;

  return <Tools onOpenMcpSettings={onOpenMcpSettings} />;
}

/**
 * A server's state on the home page as one short action, or a quiet note while it's busy. Calmer than the settings
 * labels: nothing is coloured as a warning here, since a server that isn't signed in yet is a next step, not a fault.
 */
function homeAction(s: McpServerStatus): {
  label: string | null;
  request?: McpRequest;
} {
  switch (s.state) {
    case 'needs-auth':
      return {
        label: 'Sign in',
        request: {type: 'mcp.signIn', name: s.name},
      };
    case 'error':
      return {label: 'Retry', request: {type: 'mcp.restart', name: s.name}};
    case 'authorizing':
      return {label: 'Signing in…'};
    case 'starting':
      return {label: 'Connecting…'};
    default:
      return {label: null};
  }
}

function Tools({onOpenMcpSettings}: {onOpenMcpSettings: () => void}) {
  const {view, run} = useMcpView();
  const servers = (view?.servers ?? []).filter(s => s.state !== 'disabled');
  // The curated list is only worth fetching when there's nothing connected to show.
  const catalog = useMcpCatalog({}, view !== null && servers.length === 0);

  // Hidden while loading, so the page doesn't flicker from one list to the other.
  if (!view) return null;

  if (servers.length > 0) {
    const shown = [...servers]
      .sort(
        (a, b) =>
          Number(a.state !== 'connected') - Number(b.state !== 'connected'),
      )
      .slice(0, TOOLS_LIMIT);

    return (
      <ListSection label="Tools">
        {shown.map(s => {
          const {label, request} = homeAction(s);

          return (
            <ListRow
              key={s.name}
              onClick={request ? () => void run(request) : onOpenMcpSettings}
            >
              <McpLogo server={s.name} size={16} />
              <span className="flex-1 truncate text-ink">{s.name}</span>
              {label ? (
                <span
                  className={cn(
                    'shrink-0 truncate',
                    request ? 'text-ink' : 'text-muted-ink',
                  )}
                >
                  {label}
                </span>
              ) : (
                s.state === 'connected' && <StatusDot tone="good" />
              )}
            </ListRow>
          );
        })}
        <ListRow muted onClick={onOpenMcpSettings}>
          Manage →
        </ListRow>
      </ListSection>
    );
  }

  if (!catalog) return null;

  return (
    <ListSection label="No tools connected yet">
      {catalog.entries.slice(0, SUGGESTED_LIMIT).map(e => (
        <ListRow key={e.id} onClick={onOpenMcpSettings}>
          {e.icon ? (
            <img src={e.icon} alt="" width={16} height={16} />
          ) : (
            <PlugIcon size={16} className="text-muted-ink" />
          )}
          <span className="flex-1 truncate text-ink">Connect {e.name}</span>
          <span className="shrink-0 truncate text-muted-ink">
            {e.description}
          </span>
        </ListRow>
      ))}
      <ListRow muted onClick={onOpenMcpSettings}>
        Browse all →
      </ListRow>
    </ListSection>
  );
}

function ListSection({label, children}: {label: string; children: ReactNode}) {
  return (
    <section className="flex flex-col text-left">
      <span className="mb-1 type-eyebrow uppercase text-muted-ink">
        {label}
      </span>
      <div className="flex flex-col divide-y divide-hairline/50">
        {children}
      </div>
    </section>
  );
}

function ListRow({
  onClick,
  muted,
  children,
}: {
  onClick: () => void;
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-w-0 cursor-pointer items-center gap-2.5 py-2 text-left text-[13px] outline-none hover:text-ink focus-visible:underline ${muted ? 'text-muted-ink' : ''}`}
    >
      {children}
    </button>
  );
}

/** 4×4 Bayer matrix, as thresholds in 0..1, for ordered dithering. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
  v => (v + 0.5) / 16,
);

/** Grid pitch and dot size, in CSS pixels. */
const CELL = 5;
const DOT = 2;
/** How strongly the dots show over the page, at their brightest. */
const DOTS_OPACITY = 0.18;

/**
 * A pixelated, dithered dot grid behind the empty thread: dense and bright in the bottom-right corner,
 * thinning out to a sparse grid across the page. Tinted with the theme's primary colour.
 *
 * A theme replaces it by setting `--backdrop` to any CSS `background` value (a gradient, `url(...) center / cover`), or `none`
 * for a plain page.
 */
export function PixelDither() {
  const ref = useRef<HTMLCanvasElement>(null);
  const host = useContext(BackdropHostContext);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;

    const draw = () => {
      const {width, height} = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      // The theme paints its own backdrop as the canvas's CSS background; no dots over it.
      if (getComputedStyle(canvas).getPropertyValue('--backdrop').trim())
        return;
      ctx.fillStyle = getComputedStyle(canvas).color;
      const cols = Math.ceil(width / CELL);
      const rows = Math.ceil(height / CELL);
      const reach = Math.hypot(width, height) * 0.55;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          // Laid out from the bottom-right corner, so the densest dots sit flush with both edges.
          const x = width - DOT - c * CELL;
          const y = height - DOT - r * CELL;
          // Glow from the bottom-right corner, with a floor so the whole page keeps a faint grid.
          const glow = Math.max(
            0,
            1 - Math.hypot(width - x, (height - y) * 1.4) / reach,
          );

          const intensity = 0.12 + 0.75 * glow * glow;
          if (intensity <= (BAYER[(r % 4) * 4 + (c % 4)] ?? 0)) continue;
          ctx.globalAlpha = DOTS_OPACITY * (0.25 + 0.75 * glow);
          ctx.fillRect(x, y, DOT, DOT);
        }
      }
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    // Picking or editing a theme changes the tint, or swaps the dots for the theme's backdrop.
    const unsubscribe = subscribeTheme(draw);

    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [host]);

  const canvas = (
    <canvas
      ref={ref}
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-0 size-full text-primary',
        !host && '-z-10',
      )}
      style={{background: 'var(--backdrop, none)'}}
    />
  );

  return host ? createPortal(canvas, host) : canvas;
}

/**
 * The chosen place is marked by a selected row rather than a check, so no room is kept for one on the right and every
 * row, "New worktree…" included, lines up on the same edges.
 */
const placeItemClass =
  'pr-2 data-checked:bg-selected data-checked:text-ink [&_[data-slot=dropdown-menu-radio-item-indicator]]:hidden';

/**
 * "on <place>" under the greeting: where the new thread starts, Local by its branch or a worktree by its name, as a
 * menu to start it elsewhere. Only shown when the project has worktrees on this machine; with just the main checkout
 * there is nothing to choose.
 */
function PlacePicker({
  project,
  worktreeId,
  placement,
  onPlace,
  onNewWorktree,
}: {
  project: Project;
  worktreeId: string | null;
  placement: Placement;
  onPlace: (worktreeId: string | null) => void;
  onNewWorktree?: () => void;
}) {
  const worktrees = project.worktrees.filter(w => w.placement === placement);
  const shown = worktrees.length > 0;
  const key = `${project.id}:${placement}`;

  // The branch git last gave for this project and placement; undefined while it hasn't answered yet.
  const [read, setRead] = useState<{key: string; branch: string | null}>();

  // Until git answers, start from what the sidebar last read, so the line opens on the branch rather than on "Local"
  // and then jumping to it a moment later.
  const cached =
    read?.key === key ? null : cachedWorktreeStatus(project.id, placement);

  let branch: string | null | undefined;

  if (read?.key === key) branch = read.branch;
  else if (cached) branch = cached.git ? cached.branch : null;

  // Local's branch can change outside the app, so it's read again when the window comes back into focus.
  useEffect(() => {
    if (!shown) return;
    let live = true;
    const load = () =>
      host
        .getWorktreeStatus(project.id, placement)
        .then(s => live && setRead({key, branch: s.git ? s.branch : null}))
        .catch(() => live && setRead({key, branch: null}));

    load();
    window.addEventListener('focus', load);

    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [project.id, placement, shown, key]);

  if (!shown) return null;

  const current = worktreeId
    ? worktrees.find(w => w.id === worktreeId)
    : undefined;

  const branchOf = (w: (typeof worktrees)[number]) =>
    [...new Set(w.repos.map(r => r.branch))].join(', ');

  const localName = placement === 'cloud' ? 'Cloud' : 'Local';
  const mainLabel = branch ?? localName;
  const name = current ? current.name : mainLabel;
  const Icon = current ? GitForkIcon : GitBranchIcon;

  return (
    <p
      className={cn(
        'inline-flex max-w-56 items-center gap-1 text-[13px] text-muted-soft',
        // Nothing read yet on Local: hold the line's room but leave it blank rather than flash "Local".
        !current && branch === undefined && 'invisible',
      )}
    >
      <span className="shrink-0 opacity-70">on</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 outline-none hover:bg-floor-hover hover:text-ink data-popup-open:text-ink"
          title={`${name}. Choose where the thread starts`}
        >
          <Icon size={12} className="shrink-0" />
          <span className="truncate">{name}</span>
          <ChevronDownIcon size={12} className="shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="center"
          sideOffset={6}
          className="w-72 max-w-none text-left"
        >
          <DropdownMenuRadioGroup
            value={worktreeId ?? ''}
            onValueChange={v => {
              const next = (v as string) || null;
              if (next !== worktreeId) onPlace(next);
            }}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel>Start this thread in</DropdownMenuLabel>
              <DropdownMenuRadioItem value="" className={placeItemClass}>
                <GitBranchIcon />
                <span className="min-w-0 truncate">{mainLabel}</span>
              </DropdownMenuRadioItem>
              {worktrees.map(w => {
                const b = branchOf(w);

                return (
                  <DropdownMenuRadioItem
                    key={w.id}
                    value={w.id}
                    className={placeItemClass}
                    disabled={!!w.problem}
                    title={w.problem ?? w.name}
                  >
                    <GitForkIcon />
                    <span className="min-w-0 truncate">{w.name}</span>
                    {b && b !== w.name && (
                      <span className={cn(menuMetaClass, 'max-w-36 truncate')}>
                        {b}
                      </span>
                    )}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuGroup>
          </DropdownMenuRadioGroup>
          {onNewWorktree && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onNewWorktree}>
                <PlusIcon size={13} />
                New worktree…
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </p>
  );
}

/** New-thread pages already shown this session, by place: only a page opened for the first time rises in, so coming back to a draft (from Bots, another thread) doesn't replay the entrance. */
const shownNewThreads = new Set<string>();

/** An empty thread: the project it works in, the composer front and centre, and a way back to recent work. */
export function NewThread({
  project,
  projects,
  onProject,
  onNewProject,
  composer,
  threads,
  onOpenThread,
  onOpenMcpSettings,
  worktreeId,
  placement,
  onPlace,
  onNewWorktree,
}: {
  project: Project;
  /** The worktree the new thread starts in, or null for the main checkout. */
  worktreeId: string | null;
  /** The machine it starts on; only that machine's worktrees are offered. */
  placement: Placement;
  /** Starts the thread in a worktree instead, or the main checkout for null. */
  onPlace: (worktreeId: string | null) => void;
  /** Opens the new worktree dialog; absent when the project can't make one now. */
  onNewWorktree?: () => void;
  /** The threads in the place the new thread starts in; the page lists this project's most recent ones. */
  threads: ThreadSummary[];
  onOpenThread: (threadId: string) => void;
  /** Opens Settings on the MCP tab. */
  onOpenMcpSettings: () => void;
  /** Projects the thread could start in instead; picking one starts it there. */
  projects: Project[];
  onProject: (projectId: string) => void;
  /** Opens the form for a new project. */
  onNewProject: () => void;
  /** The composer, with the line saying where the thread works under it. */
  composer: ReactNode;
}) {
  const place = `${project.id}:${worktreeId ?? placement}`;
  // Read once on mount, so the page keeps its first answer while it stays open.
  const [rise] = useState(() => !shownNewThreads.has(place));

  useEffect(() => {
    shownNewThreads.add(place);
  }, [place]);

  return (
    // The greeting fills the page and the composer sits at the bottom, where the docked one will be once it starts.
    <div
      className={cn(
        'relative isolate flex min-h-full w-full flex-col pt-8',
        rise && 'animate-[rise-in_300ms_var(--ease-out)]',
      )}
    >
      <PixelDither />
      <div className="flex flex-1 flex-col items-center justify-center gap-5 py-10 text-center">
        <Mascot size={88} />
        <div className="flex flex-col items-center gap-1.5">
          <h1 className="text-[20px] leading-tight font-normal text-ink">
            What should we build in{' '}
            <DropdownMenu>
              <DropdownMenuTrigger
                className="cursor-pointer underline decoration-muted-soft decoration-dotted underline-offset-4 outline-none hover:decoration-ink"
                title="Choose a workspace"
              >
                {project.name}
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="center"
                sideOffset={6}
                className="min-w-48"
              >
                {projects.map(p => (
                  <DropdownMenuItem key={p.id} onClick={() => onProject(p.id)}>
                    <ProjectGlyph icon={p.icon} size={13} />
                    <span className="flex-1 truncate">{p.name}</span>
                    {p.id === project.id && <CheckIcon size={13} />}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onNewProject}>
                  <PlusIcon size={13} />
                  <span className="flex-1">New workspace</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            ?
          </h1>
          <PlacePicker
            project={project}
            worktreeId={worktreeId}
            placement={placement}
            onPlace={onPlace}
            onNewWorktree={onNewWorktree}
          />
        </div>
      </div>

      {/* Reserves a scrollbar gutter like the composer's dock, so both centre alike; the extra inset keeps the list
      just inside the composer's edges. Reserving a steady height for up to 5 tools + footer keeps the greeting above
      in one place when switching between branches/worktrees with different lists. */}
      <div className="w-full overflow-hidden [scrollbar-gutter:stable_both-edges]">
        <div className="mx-auto flex min-h-[272px] w-full max-w-(--content-width) flex-col justify-end px-8 pb-4">
          <StartingPoints
            {...(() => {
              const own = threads.filter(
                t =>
                  t.projectId === project.id &&
                  t.archivedAt === null &&
                  !t.automationId &&
                  !t.reviewOf &&
                  !t.privateTo,
              );

              return {
                hasThreads: own.length > 0,
                // Only what needs you or just finished: running, waiting, interrupted, or done and not yet read.
                threads: own
                  .filter(
                    t =>
                      t.status === 'running' ||
                      t.status === 'waiting' ||
                      t.interrupted ||
                      t.unread,
                  )
                  .sort((a, b) => b.updatedAt - a.updatedAt)
                  .slice(0, RECENT_LIMIT),
              };
            })()}
            onOpenThread={onOpenThread}
            onOpenMcpSettings={onOpenMcpSettings}
          />
        </div>
      </div>

      {composer}
    </div>
  );
}
