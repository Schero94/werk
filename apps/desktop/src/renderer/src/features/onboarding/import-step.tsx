import type {
  ImportAppId,
  ImportScan,
} from '@n8n-loop/protocol/host-api/imports';
import {
  ArrowRightIcon,
  CheckIcon,
  FolderIcon,
  Loader2Icon,
  type LucideIcon,
  PlugIcon,
  SparklesIcon,
} from 'lucide-react';
import {useState} from 'react';
import {
  type SimpleIcon,
  siClaudecode,
  siCursor,
  siOpencode,
} from 'simple-icons';

import {Button} from '@/components/ui/button';
import {Switch} from '@/components/ui/switch';
import {McpLogo} from '@/features/mcp/mcp-icons';
import {McpIconsContext, useMcpIcons} from '@/features/mcp/use-mcp-icons';
import {local} from '@/lib/host';
import {notify} from '@/lib/notify';
import {cn} from '@/lib/utils';

import {OUTLINE_ACTION, PRIMARY_ACTION, TEXT_ACTION} from './actions';
import {BackLink} from './back-link';
import {
  allChosen,
  appsWithItems,
  chosenItems,
  IMPORT_KINDS,
  type ImportKind,
  importSummary,
  kindPreview,
  kindTitle,
  newItems,
  shownItems,
  toSelection,
} from './import-choices';

const ICONS: Record<ImportKind, LucideIcon> = {
  connections: PlugIcon,
  projects: FolderIcon,
  skills: SparklesIcon,
};

// Codex has no simple-icons mark, so it borrows OpenAI's from the bundled provider logos.
const OPENAI_LOGO = import.meta.glob<string>(
  '../../assets/provider-logos/openai.svg',
  {eager: true, query: '?url', import: 'default'},
)['../../assets/provider-logos/openai.svg'];

const APP_ICONS: Partial<Record<ImportAppId, SimpleIcon>> = {
  'claude-code': siClaudecode,
  cursor: siCursor,
  opencode: siOpencode,
};

/** An app's logo in one colour, the chip's text colour. */
function AppLogo({app}: {app: ImportAppId}) {
  const icon = APP_ICONS[app];
  if (icon)
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden
        className="size-3.5 shrink-0"
        fill="currentColor"
      >
        <path d={icon.path} />
      </svg>
    );

  if (app === 'codex' && OPENAI_LOGO) {
    const mask = `url("${OPENAI_LOGO}") center / contain no-repeat`;

    return (
      <span
        aria-hidden
        className="size-3.5 shrink-0 bg-current"
        style={{mask, WebkitMask: mask}}
      />
    );
  }

  return null;
}

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

/**
 * The last step of setup when other coding agents are on this computer: bring over their MCP servers, projects and
 * skills. Choose the apps, switch a kind off, or edit a kind's list item by item. What n8n Loop already has is listed
 * as added and can't be chosen. Nothing in the other apps changes.
 */
export function ImportStep({
  scan,
  onFinish,
  onBack,
}: {
  scan: ImportScan;
  /** To the step before. */
  onBack: () => void;
  /** Ends setup, after an import or without one. */
  onFinish: () => Promise<void>;
}) {
  const [choices, setChoices] = useState(() => allChosen(scan));
  /** The kind whose list is open, and the ids switched off there until saved. */
  const [editing, setEditing] = useState<ImportKind | null>(null);
  const [draft, setDraft] = useState<ReadonlySet<string>>(new Set());
  const mcpIcons = useMcpIcons();
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const useful = appsWithItems(scan);
  const kinds = IMPORT_KINDS.filter(
    k => shownItems(scan, k.id, choices.apps).length > 0,
  );

  const selection = toSelection(scan, choices);
  const nothing =
    selection.connections.length +
      selection.projects.length +
      selection.skills.length ===
    0;

  const toggleApp = (id: ImportAppId) =>
    setChoices(c => {
      const apps = new Set(c.apps);
      if (!apps.delete(id)) apps.add(id);

      return {...c, apps};
    });

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);

    try {
      await work();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
      setImporting(false);
    }
  };

  const runImport = () =>
    run(async () => {
      setImporting(true);
      const result = await local()?.runImport(selection);
      const summary = result && importSummary(result);

      // Notices are one line each, so the follow-up is its own.
      if (summary) notify(summary);
      if (result && result.connections > 0)
        notify('Some connections ask you to sign in on first use', 'info');
      if (result && result.problems.length > 0)
        notify(
          `Couldn't import ${result.problems.length === 1 ? result.problems[0] : `${result.problems.length} items`}`,
          'warning',
        );
      await onFinish();
    });

  if (editing) {
    const kind = IMPORT_KINDS.find(k => k.id === editing)!;
    const items = shownItems(scan, editing, choices.apps);
    const fresh = newItems(items);
    const added = items.length - fresh.length;
    const on = fresh.filter(i => !draft.has(i.id)).length;
    const all = on === fresh.length;

    const save = () => {
      setChoices(c => ({
        ...c,
        skipped: {...c.skipped, [editing]: draft},
        // Saving a list with nothing in it turns the kind off; choosing something turns it back on.
        kinds: {...c.kinds, [editing]: on > 0},
      }));

      setEditing(null);
    };

    return (
      <div
        key={editing}
        className="flex min-h-0 flex-1 animate-in flex-col duration-200 fade-in"
      >
        <BackLink onClick={() => setEditing(null)} />
        <h1 className="type-h2 text-ink capitalize">{kind.many}</h1>
        <div className="mt-2 flex items-center justify-between">
          <p className="type-body text-muted-ink">
            {fresh.length > 0 && `${on} of ${fresh.length} selected`}
            {fresh.length > 0 && added > 0 && ' · '}
            {added > 0 && `${added} already added`}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className={cn(fresh.length === 0 && 'invisible')}
            onClick={() =>
              // Items of apps that aren't chosen keep their own state.
              setDraft(d => {
                const next = new Set(d);
                for (const i of fresh)
                  if (all) next.add(i.id);
                  else next.delete(i.id);

                return next;
              })
            }
          >
            {all ? 'Disable all' : 'Enable all'}
          </Button>
        </div>
        <McpIconsContext.Provider value={mcpIcons}>
          <div className="mt-4 flex max-h-[46vh] min-h-0 flex-col divide-y divide-hairline overflow-y-auto rounded-(--radius-card) border border-hairline">
            {items.map(item => (
              <label
                key={item.id}
                className={cn(
                  'flex items-center gap-3 px-3.5 py-2.5',
                  !item.existing && 'cursor-pointer hover:bg-floor-hover',
                )}
              >
                {editing === 'connections' && (
                  // A fixed box, so the smaller plug fallback lines up with real logos.
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <McpLogo
                      server={item.name}
                      size={16}
                      className={cn(item.existing && 'opacity-60')}
                    />
                  </span>
                )}
                {editing === 'projects' && (
                  <FolderIcon
                    className={cn(
                      'size-4 shrink-0 text-muted-ink',
                      item.existing && 'opacity-60',
                    )}
                  />
                )}
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span
                    className={cn(
                      'shrink-0 type-small font-medium',
                      item.existing ? 'text-muted-ink' : 'text-ink',
                    )}
                  >
                    {item.name}
                  </span>
                  <span
                    className={cn(
                      'truncate type-caption',
                      item.path ? 'text-muted-soft/60' : 'text-muted-ink',
                    )}
                    title={item.path}
                  >
                    {item.path ??
                      scan.apps
                        .filter(a => item.from.includes(a.id))
                        .map(a => a.name)
                        .join(', ')}
                  </span>
                </span>
                {item.existing ? (
                  <span className="flex shrink-0 items-center gap-1 type-caption text-muted-ink">
                    <CheckIcon className="size-3.5" /> Already added
                  </span>
                ) : (
                  <Switch
                    checked={!draft.has(item.id)}
                    onCheckedChange={checked =>
                      setDraft(d => {
                        const next = new Set(d);
                        if (checked) next.delete(item.id);
                        else next.add(item.id);

                        return next;
                      })
                    }
                  />
                )}
              </label>
            ))}
          </div>
        </McpIconsContext.Provider>
        <div className="mt-auto flex items-center justify-end pt-10">
          <Button size="lg" className={PRIMARY_ACTION} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 animate-in flex-col duration-200 fade-in">
      <BackLink onClick={onBack} disabled={busy} />
      <h1 className="type-h2 text-ink">Bring your setup with you</h1>
      <p className="mt-2 type-body text-muted-ink">
        I found these on this computer. Pick the apps to import from, then what
        to bring.
      </p>
      <div
        role="group"
        aria-label="Apps to import from"
        className="mt-5 flex flex-wrap gap-2"
      >
        {/* Apps with nothing to bring aren't shown at all. */}
        {scan.apps
          .filter(app => useful.has(app.id))
          .map(app => {
            const on = choices.apps.has(app.id);

            return (
              <button
                key={app.id}
                type="button"
                aria-pressed={on}
                disabled={busy}
                onClick={() => toggleApp(app.id)}
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-full border px-3 type-small transition-colors duration-(--duration-fast) focus-visible:outline-2 focus-visible:outline-ring',
                  on
                    ? 'border-ink bg-selected text-ink'
                    : 'border-hairline text-muted-ink hover:border-hairline-strong',
                )}
              >
                <AppLogo app={app.id} />
                {app.name}
              </button>
            );
          })}
      </div>
      <div className="mt-4 flex flex-col gap-2">
        {kinds.length === 0 && (
          <p className="py-6 type-small text-muted-ink">
            Pick at least one app above.
          </p>
        )}
        {kinds.map(k => {
          const Icon = ICONS[k.id];
          const shown = shownItems(scan, k.id, choices.apps);
          const chosen = chosenItems(scan, k.id, choices);
          const fresh = newItems(shown).length;

          return (
            <div
              key={k.id}
              className="flex items-center gap-3 rounded-(--radius-card) border border-hairline p-3.5"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-(--radius-md) border border-hairline text-ink">
                <Icon className="size-4" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="type-small font-medium text-ink">
                  {fresh > 0
                    ? kindTitle(k.id, chosen.length, fresh)
                    : kindTitle(k.id, shown.length, shown.length)}
                </span>
                <span className="truncate type-caption text-muted-ink">
                  {kindPreview(
                    chosen.map(i => i.name),
                    fresh,
                    shown.length - fresh,
                  )}
                </span>
              </span>
              <Button
                size="sm"
                className={OUTLINE_ACTION}
                disabled={busy}
                onClick={() => {
                  setDraft(choices.skipped[k.id]);
                  setEditing(k.id);
                }}
              >
                Edit
              </Button>
              <Switch
                aria-label={`Import ${k.many}`}
                checked={choices.kinds[k.id] && chosen.length > 0}
                disabled={busy || chosen.length === 0}
                onCheckedChange={checked =>
                  setChoices(c => ({
                    ...c,
                    kinds: {...c.kinds, [k.id]: checked},
                  }))
                }
              />
            </div>
          );
        })}
      </div>
      {error && <p className="mt-3 type-caption text-error-ink">{error}</p>}
      <div className="mt-auto flex items-center justify-between pt-10">
        <Button
          size="lg"
          disabled={busy}
          className={TEXT_ACTION}
          onClick={() => void run(onFinish)}
        >
          Skip
        </Button>
        <Button
          size="lg"
          className={PRIMARY_ACTION}
          disabled={busy || nothing}
          onClick={runImport}
        >
          {importing ? (
            <>
              <Loader2Icon className="animate-spin" /> Importing…
            </>
          ) : (
            <>
              Import <ArrowRightIcon />
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
