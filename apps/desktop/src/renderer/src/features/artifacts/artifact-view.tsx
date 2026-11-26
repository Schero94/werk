import {
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  pageFrameUrl,
  type PreviewMessage,
  type PreviewPage,
  previewThumbUrl,
  previewUrl,
} from '@n8n-loop/protocol/host-api/preview';
import {cn} from 'cn';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  SparklesIcon,
  SplitIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react';
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {createPortal} from 'react-dom';

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SidebarFrame,
  SidebarNav,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
} from '@/features/sidebar';
import {useLatest} from '@/lib/hooks';
import {local} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {
  dismissNotice,
  type NoticeOptions,
  notify,
  showNotice,
} from '@/lib/notify';

import {CodeGuideView} from './code-guide-view';
import {useArtifacts} from './context';
import {
  type Artifact,
  type ArtifactAt,
  type ArtifactVersion,
  choiceText,
  latest,
  versionAt,
} from './model';
import {useColorMode, usePageMessages} from './page-frame';
import {ArtifactIcon, IconButton, KindTag, Thumb} from './parts';

/** Which artifact a frame shows, for naming it in a fix. */
interface FrameOf {
  title: string;
  n: number;
  /** The page's label, when the version has several. */
  label?: string;
}

/** Names an artifact's version in a fix; a queued fix with it is the one a newer error replaces. */
function fixKey(of: FrameOf): string {
  return `"${of.title}"${of.label ? ` (${of.label})` : ''} v${of.n}`;
}

/** The message Fix it sends. */
function fixText(of: FrameOf, error: string): string {
  return `The preview ${fixKey(of)} throws an error:\n\n\`\`\`\n${error}\n\`\`\`\n\nFix it and show the preview again.`;
}

let errorNotices = 0;

/**
 * A page's error as a notice, top right, with one action: Fix it sends the error to the assistant, or queues it while a
 * turn runs. Then it says so, until the next version replaces this frame, which takes the notice away. Renders nothing
 * itself.
 */
function ErrorNotice({
  error,
  of,
  onDismiss,
}: {
  error: string;
  of?: FrameOf;
  onDismiss: () => void;
}) {
  const {fix} = useArtifacts();
  const [details, setDetails] = useState(false);
  const [sent, setSent] = useState(false);
  const key = of ? fixKey(of) : null;
  const queued = !!(fix && key && fix.queued(key));
  // Sent while idle: the assistant is on it. Sent while busy and since taken out of the queue: offer it again.
  const fixing = sent && !queued && fix?.busy;

  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  // One notice per mount; taken away (not dismissed by the user) when the frame goes.
  const notice = useRef<{id: string; gone: boolean} | null>(null);

  useEffect(() => {
    const own = {id: `artifact-error-${++errorNotices}`, gone: false};
    notice.current = own;

    return () => {
      own.gone = true;
      dismissNotice(own.id);
    };
  }, []);

  let content: Omit<NoticeOptions, 'id' | 'onDismiss'>;

  if (queued && key && fix) {
    content = {
      tone: 'done',
      title: 'Fix queued',
      lines: ['Sends after the current response'],
      actions: [
        {
          label: 'Undo',
          onClick: () => {
            fix.unqueue(key);
            setSent(false);
          },
        },
      ],
    };
  } else if (fixing) {
    content = {
      tone: 'busy',
      title: 'Assistant is fixing this',
      lines: [
        of
          ? `A new version of ${of.title} will appear in its tab`
          : 'A new version will appear in its tab',
      ],
    };
  } else {
    content = {
      tone: 'error',
      title: of ? `${of.title} hit an error` : 'This page hit an error',
      code: error,
      codeOpen: details,
      actions: [
        {
          label: (
            <>
              Details
              <ChevronDownIcon
                className={cn('transition-transform', details && 'rotate-180')}
              />
            </>
          ),
          expanded: details,
          onClick: () => setDetails(d => !d),
        },
        ...(fix && key && of
          ? [
              {
                primary: true,
                label: (
                  <>
                    {!fix.busy && <SparklesIcon />}
                    {fix.busy ? 'Queue fix' : 'Fix it'}
                  </>
                ),
                onClick: () => {
                  fix.send(fixText(of, error), key);
                  setSent(true);
                },
              },
            ]
          : []),
      ],
    };
  }

  // Shown, then updated in place as the fix goes along.
  useEffect(() => {
    const own = notice.current;
    if (!own || own.gone) return;
    showNotice({
      ...content,
      id: own.id,
      sticky: true,
      onDismiss: () => {
        if (!own.gone) dismiss.current();
      },
    });
  });

  return null;
}

/** A live page laid out at its own size and scaled down to fit its box, with any error it reports. */
function FitFrame({
  src,
  page,
  kit,
  of,
  interactive = true,
}: {
  src: string;
  page: PreviewPage;
  /** On the design kit: no background of its own, and it follows the app's light or dark mode. */
  kit?: boolean;
  /** Which artifact this is, for Fix it; absent shows the error without it. */
  of?: FrameOf;
  interactive?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const mode = useColorMode();
  usePageMessages(frame);
  const [size, setSize] = useState({w: 0, h: 0});
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({w: el.clientWidth, h: el.clientHeight});
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const msg = e.data as PreviewMessage;
      if (msg?.source === 'rokura-preview' && msg.type === 'error')
        setError(msg.message);
    };

    window.addEventListener('message', onMessage);

    return () => window.removeEventListener('message', onMessage);
  }, []);

  const width = page.width ?? DESKTOP_WIDTH;
  // A fixed-width page keeps the box's height; any other is a desktop window.
  const height = page.width ? Math.max(DESKTOP_HEIGHT, size.h) : DESKTOP_HEIGHT;
  const scale = Math.min(1, size.w / width, size.h / height) || 0;

  return (
    <div ref={box} className="relative size-full overflow-hidden">
      {scale > 0 && (
        <div
          className={cn(
            'absolute overflow-hidden rounded-[10px] shadow-(--shadow-md) ring-1 ring-hairline-soft',
            kit ? 'bg-surface' : 'bg-white',
          )}
          style={{
            width: width * scale,
            height: height * scale,
            left: (size.w - width * scale) / 2,
            top: (size.h - height * scale) / 2,
          }}
        >
          <iframe
            // Remount on a mode switch: a src that differs only in its #mode hash doesn't reload the page, and its
            // diagrams bake their colours in when drawn.
            key={kit ? mode : undefined}
            ref={frame}
            title={page.label}
            src={kit ? pageFrameUrl(src, {mode}) : src}
            // No allow-same-origin: the page gets an opaque origin, so it can't touch the app or other artifacts.
            sandbox="allow-scripts allow-forms"
            className="block border-0"
            style={{
              width,
              height,
              transform: `scale(${scale})`,
              transformOrigin: '0 0',
              pointerEvents: interactive ? 'auto' : 'none',
              ...(kit && {colorScheme: mode}),
            }}
          />
        </div>
      )}
      {error && !dismissed && (
        <ErrorNotice
          error={error}
          of={of}
          onDismiss={() => setDismissed(true)}
        />
      )}
    </div>
  );
}

type Mode = 'single' | 'compare';

const MODES: {value: Mode; label: string; icon: ReactNode}[] = [
  {value: 'single', label: 'Single', icon: <SquareIcon size={12} />},
  {value: 'compare', label: 'Compare', icon: <SplitIcon size={12} />},
];

/** Two pages over each other, the base one revealed up to a handle the user drags. */
function SliderCompare({
  shown,
  base,
}: {
  shown: {src: string; page: PreviewPage; kit?: boolean};
  base: {src: string; page: PreviewPage; kit?: boolean};
}) {
  const [pos, setPos] = useState(50);
  const area = useRef<HTMLDivElement>(null);

  const drag = (e: React.PointerEvent) => {
    const r = area.current?.getBoundingClientRect();
    if (r)
      setPos(
        Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)),
      );
  };

  const tag =
    'pointer-events-none absolute top-2 rounded-full bg-surface/90 px-2 type-caption leading-5 text-ink shadow-(--shadow-sm)';

  return (
    <div ref={area} className="relative size-full select-none">
      <div className="absolute inset-0">
        <FitFrame {...shown} interactive={false} />
      </div>
      <div
        className="absolute inset-0"
        style={{clipPath: `inset(0 ${100 - pos}% 0 0)`}}
      >
        <FitFrame {...base} interactive={false} />
      </div>
      <div className={cn(tag, 'left-2')}>{base.page.label}</div>
      <div className={cn(tag, 'right-2')}>{shown.page.label}</div>
      <div
        role="slider"
        aria-label="Compare"
        aria-valuenow={Math.round(pos)}
        tabIndex={0}
        className="absolute inset-y-0 w-6 -translate-x-1/2 cursor-ew-resize touch-none outline-none"
        style={{left: `${pos}%`}}
        onPointerDown={e => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(e);
        }}
        onPointerMove={e => e.buttons && drag(e)}
        onKeyDown={e => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.stopPropagation();
          setPos(p =>
            Math.max(0, Math.min(100, p + (e.key === 'ArrowLeft' ? -5 : 5))),
          );
        }}
      >
        <div className="mx-auto h-full w-0.5 bg-ink/70" />
        <div className="absolute top-1/2 left-1/2 flex size-7 -translate-1/2 items-center justify-center rounded-full bg-surface text-ink shadow-(--shadow-md) ring-1 ring-hairline">
          <SplitIcon size={13} />
        </div>
      </div>
    </div>
  );
}

/**
 * The tab's side panel, laid out like the app's settings navigation: how to view the pages, then every version's
 * pages as thumbnails, newest first, and the Choose button for the one shown.
 */
function VersionsPanel({
  threadId,
  artifact,
  v,
  index,
  mode,
  onMode,
  baseIndex,
  onBaseIndex,
  onPick,
  onDraft,
  onBack,
}: {
  threadId: string;
  artifact: Artifact;
  v: ArtifactVersion;
  index: number;
  mode: Mode;
  onMode: (mode: Mode) => void;
  baseIndex: number;
  onBaseIndex: (index: number) => void;
  onPick: (n: number, page: number) => void;
  onDraft?: (text: string) => void;
  onBack: () => void;
}) {
  const page = v.pages[index]!;
  const several = v.pages.length > 1;
  const comparing = several && mode === 'compare';
  const versions = artifact.versions;

  return (
    <>
      <div className="shrink-0 px-2 pb-2">
        <SidebarNav onClick={onBack}>
          <ChevronLeftIcon size={14} />
          Back to chat
        </SidebarNav>
      </div>
      <SidebarScroll>
        {several && (
          <>
            <SidebarSection>View</SidebarSection>
            <div className="flex flex-col gap-2 px-1">
              <div className="grid grid-cols-2 rounded-(--radius-sm) bg-surface-card p-0.5">
                {MODES.map(m => (
                  <button
                    key={m.value}
                    type="button"
                    aria-pressed={m.value === mode}
                    onClick={() => onMode(m.value)}
                    className={cn(
                      'flex cursor-pointer items-center justify-center gap-1.5 rounded-[calc(var(--radius-sm)-2px)] type-small leading-7 transition-colors [&_svg]:text-current',
                      m.value === mode
                        ? 'bg-surface font-medium text-ink shadow-(--shadow-sm)'
                        : 'text-muted-ink hover:text-ink',
                    )}
                  >
                    {m.icon}
                    {m.label}
                  </button>
                ))}
              </div>
              {comparing && (
                <div className="flex flex-col gap-1">
                  <span className="px-1 type-caption text-muted-ink">
                    Against
                  </span>
                  <Select
                    value={String(baseIndex)}
                    onValueChange={x => x != null && onBaseIndex(Number(x))}
                    items={v.pages.map((p, i) => ({
                      value: String(i),
                      label: p.label,
                    }))}
                  >
                    <SelectTrigger
                      size="sm"
                      className="w-full bg-surface type-small"
                      aria-label="Compare against"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {v.pages.map((p, i) => (
                        <SelectItem key={p.file} value={String(i)}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </>
        )}

        {versions.toReversed().map(x => (
          <section key={x.callId}>
            <SidebarSection className="flex items-center gap-1.5">
              {versions.length > 1 ? (
                <>
                  <span className="shrink-0 text-ink">v{x.n}</span>
                  {x.title !== v.title && (
                    <span className="min-w-0 truncate">{x.title}</span>
                  )}
                </>
              ) : (
                'Versions'
              )}
            </SidebarSection>
            <div className="flex flex-col gap-2 px-1">
              {x.kind === 'code-guide' && (
                <SidebarNav onClick={() => onPick(x.n, 0)}>
                  <ArtifactIcon kind="code-guide" />
                  {x.title}
                </SidebarNav>
              )}
              {x.pages.map((p, i) => {
                const active = x.n === v.n && i === index;
                const base =
                  comparing && x.n === v.n && i === baseIndex && !active;

                return (
                  <button
                    key={p.file}
                    type="button"
                    aria-current={active}
                    onClick={() => onPick(x.n, i)}
                    className={cn(
                      'group/thumb flex cursor-pointer flex-col gap-1.5 rounded-(--radius-sm) p-1.5 text-left transition-colors',
                      active
                        ? 'bg-surface shadow-(--shadow-sm) ring-1 ring-hairline'
                        : 'hover:bg-floor-hover',
                    )}
                  >
                    <Thumb
                      src={previewThumbUrl(threadId, x.callId, p)}
                      label={p.label}
                      width={p.width}
                      className={cn(
                        'max-h-40',
                        !active && 'opacity-80 group-hover/thumb:opacity-100',
                      )}
                    />
                    <span className="flex items-center gap-1.5 px-0.5">
                      <span
                        className={cn(
                          'min-w-0 flex-1 truncate type-small',
                          active ? 'font-medium text-ink' : 'text-body-strong',
                        )}
                      >
                        {p.label}
                      </span>
                      {base && (
                        <span className="shrink-0 rounded-full bg-surface-card px-1.5 type-caption leading-5 text-muted-ink">
                          Against
                        </span>
                      )}
                      {x.n === v.n && several && i < 9 && (
                        <kbd className="shrink-0 font-sans type-caption text-muted-soft">
                          {i + 1}
                        </kbd>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </SidebarScroll>
      {several && onDraft && (
        <div className="shrink-0 border-t border-hairline-soft p-3">
          {/* A quiet surface button: the highlighted thumbnail already says which version this is. */}
          <button
            type="button"
            title={`Choose ${page.label}`}
            onClick={() => {
              onDraft(choiceText(page, v, versions.length));
              onBack();
            }}
            className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-(--radius-sm) border border-hairline-soft bg-surface type-small font-medium text-ink shadow-(--shadow-sm) transition-colors hover:bg-[linear-gradient(var(--color-floor-hover),var(--color-floor-hover))]"
          >
            <CheckIcon size={13} className="shrink-0 text-muted-ink" />
            <span className="truncate">Choose this version</span>
          </button>
        </div>
      )}
    </>
  );
}

/**
 * An artifact's tab: one page of one version, full size. Pages of the version flip with the arrow keys or 1–9 and
 * compare with a slider; a side panel, over the app's sidebar when it's open, reaches every version. A tab that
 * follows the newest version moves to each new one as the assistant shows it.
 */
interface ArtifactViewProps {
  artifact: Artifact;
  at: ArtifactAt;
  /** The tab is in front; only then does its panel take the sidebar. */
  active: boolean;
  /** Where the versions panel goes, over the app's sidebar; null puts it at the view's left edge. */
  sidebarHost: HTMLElement | null;
  onMove: (at: ArtifactAt) => void;
  /** Brings the conversation to the front, leaving the tab open. */
  onBack: () => void;
  onClose: () => void;
}

export function ArtifactView(props: ArtifactViewProps) {
  const version = versionAt(props.artifact, props.at.n);

  return version.kind === 'code-guide' ? (
    <CodeGuideView {...props} version={version} />
  ) : (
    <PageArtifactView {...props} />
  );
}

function PageArtifactView({
  artifact,
  at,
  active,
  sidebarHost,
  onMove,
  onBack,
  onClose,
}: ArtifactViewProps) {
  const {threadId, onDraft} = useArtifacts();
  const v = versionAt(artifact, at.n);
  const index = Math.min(at.page, v.pages.length - 1);
  const page = v.pages[index]!;
  const several = v.pages.length > 1;
  const versions = artifact.versions.length;
  const [mode, setMode] = useState<Mode>('single');
  const [baseIndex, setBaseIndex] = useState(0);
  const basePage = v.pages[Math.min(baseIndex, v.pages.length - 1)]!;
  const comparing = several && mode === 'compare';
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) root.current?.focus();
  }, [active]);

  const api = local();
  // Saving writes the page shown as one HTML file; it opens a native dialog, so only on the user's own machine.
  const save =
    api && threadId
      ? async () => {
          try {
            const path = await api.savePage(
              threadId,
              v.callId,
              page.file,
              several ? `${v.title} - ${page.label}` : v.title,
            );

            if (path) notify('Saved page');
          } catch (err) {
            notify(`Couldn't save the page: ${ipcErrorMessage(err)}`, 'error');
          }
        }
      : undefined;

  // Once the page has focus its keys stay in its frame; it passes Escape on, which goes back to the chat too, and
  // Cmd+S and right-clicks, which save it.
  const back = useRef(onBack);
  back.current = onBack;
  const saveRef = useLatest(save);
  useEffect(() => {
    if (!active) return;

    const onMessage = (e: MessageEvent) => {
      const msg = e.data as PreviewMessage;
      if (msg?.source !== 'rokura-preview') return;
      const frames = root.current?.querySelectorAll('iframe') ?? [];
      const from = [...frames].find(f => f.contentWindow === e.source);
      if (!from) return;

      if (msg.type === 'escape') back.current();
      else if (msg.type === 'save') void saveRef.current?.();
      else if (msg.type === 'contextmenu' && saveRef.current) {
        // The frame is drawn scaled: its point in the app is its box's corner plus the point at that scale.
        const box = from.getBoundingClientRect();
        const scale = from.offsetWidth ? box.width / from.offsetWidth : 1;
        from.parentElement?.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: box.left + msg.x * scale,
            clientY: box.top + msg.y * scale,
          }),
        );
      }
    };

    window.addEventListener('message', onMessage);

    return () => window.removeEventListener('message', onMessage);
  }, [active, saveRef]);

  if (!threadId) return null;

  const frame = (p: PreviewPage) => ({
    src: previewUrl(threadId, v.callId, p.file),
    page: p,
    kit: v.kind !== 'code-guide' && v.inline,
  });

  // Picking the newest version follows it again; picking an older one pins it.
  const pick = (n: number, page: number) =>
    onMove({
      group: artifact.group,
      n: n === latest(artifact).n ? null : n,
      page,
    });

  const go = (p: number) => onMove({...at, page: p});
  const flip = (d: number) => go((index + d + v.pages.length) % v.pages.length);

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Keys in the panel's picker are its own, even through the portal.
    if (
      e.target instanceof Element &&
      e.target.closest('[role="listbox"],[role="option"],[role="combobox"]')
    )
      return;
    const mod = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (mod && e.code === 'KeyS' && !e.altKey && !e.shiftKey) {
      if (save) void save();
    } else if (e.key === 'Escape') onBack();
    else if (e.key === 'ArrowRight' && several) flip(1);
    else if (e.key === 'ArrowLeft' && several) flip(-1);
    else if (/^[1-9]$/.test(e.key) && Number(e.key) <= v.pages.length)
      go(Number(e.key) - 1);
    else return;
    e.preventDefault();
  };

  const panel = (
    <VersionsPanel
      threadId={threadId}
      artifact={artifact}
      v={v}
      index={index}
      mode={mode}
      onMode={setMode}
      baseIndex={Math.min(baseIndex, v.pages.length - 1)}
      onBaseIndex={setBaseIndex}
      onPick={pick}
      onDraft={onDraft}
      onBack={onBack}
    />
  );

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="tabpanel"
      aria-label={v.title}
      onKeyDown={onKeyDown}
      className="absolute inset-0 flex bg-surface-soft outline-none"
    >
      {/* Shown even for one page with no other versions, so every artifact looks the same when opened. */}
      {sidebarHost ? (
        active &&
        createPortal(
          <SidebarFrame className="animate-in duration-150 fade-in-0">
            <SidebarTop title={v.title} />
            {panel}
          </SidebarFrame>,
          sidebarHost,
        )
      ) : (
        // The app's sidebar is hidden: the panel takes the view's left edge instead.
        <aside className="flex w-[248px] shrink-0 flex-col border-r border-hairline-soft pt-3 [background:var(--color-canvas)]">
          {panel}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 px-4 py-2">
          <ArtifactIcon kind={v.kind} className="text-muted-ink" />
          <span className="min-w-0 truncate type-small font-medium text-ink">
            {v.title}
          </span>
          <KindTag kind={v.kind} />
          <span className="shrink-0 type-caption text-muted-ink">
            {versions > 1 && `v${v.n}`}
            {versions > 1 && at.n !== null && ` of ${versions}`}
            {versions > 1 && several && ' · '}
            {several && page.label}
          </span>
          <span className="flex-1" />
          <IconButton label="Close tab" onClick={onClose} className="size-7">
            <XIcon size={15} />
          </IconButton>
        </div>

        <SaveMenu save={save}>
          <div className="relative min-h-0 flex-1 px-10 pt-1 pb-4">
            {several && mode === 'single' && (
              <>
                <IconButton
                  label="Previous version"
                  onClick={() => flip(-1)}
                  className="absolute top-1/2 left-1.5 z-10 size-7 -translate-y-1/2 bg-surface shadow-(--shadow-md)"
                >
                  <ChevronLeftIcon size={16} />
                </IconButton>
                <IconButton
                  label="Next version"
                  onClick={() => flip(1)}
                  className="absolute top-1/2 right-1.5 z-10 size-7 -translate-y-1/2 bg-surface shadow-(--shadow-md)"
                >
                  <ChevronRightIcon size={16} />
                </IconButton>
              </>
            )}
            {comparing ? (
              <SliderCompare
                key={`${basePage.file}-${page.file}`}
                shown={frame(page)}
                base={frame(basePage)}
              />
            ) : (
              <FitFrame
                key={`${v.callId}-${page.file}`}
                {...frame(page)}
                of={{
                  title: v.title,
                  n: v.n,
                  label: several ? page.label : undefined,
                }}
              />
            )}
          </div>
        </SaveMenu>
      </div>
    </div>
  );
}

const MAC = navigator.platform.startsWith('Mac');

/** Right-clicking the page, or around it, offers to save it; the page's own right-clicks arrive from its frame. */
function SaveMenu({
  save,
  children,
}: {
  save?: () => Promise<void>;
  children: React.ReactElement;
}) {
  if (!save) return children;

  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent>
        <ContextMenuItem onClick={() => void save()}>
          <DownloadIcon />
          Save page as…
          <span className="ml-auto pl-4 text-xs tracking-widest text-muted-ink">
            {MAC ? '⌘' : 'Ctrl+'}S
          </span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
