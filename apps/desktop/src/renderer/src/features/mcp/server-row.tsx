import type {
  McpRequest,
  McpServerConfig,
  McpServerStatus,
} from '@rokura/protocol';
import {EllipsisIcon, GlobeIcon, LogOutIcon, RotateCwIcon} from 'lucide-react';
import {useState} from 'react';

import {PencilIcon, TerminalIcon, XIcon} from '@/components/icons';
import {InfoHint} from '@/components/info-hint';
import {
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {StatusDot, type StatusTone} from '@/components/status-dot';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Switch} from '@/components/ui/switch';
import {cn} from '@/lib/utils';

import {SecretFields, saveSecrets} from './secret-fields';
import {ToolList} from './tool-list';

export interface ServerRowActions {
  restart: () => void;
  signIn: () => void;
  signOut: () => void;
  toggle?: () => void;
  edit?: () => void;
  remove?: () => void;
}

/** What the user can do with a server they see from `projectId` (null: the global settings). */
export function serverRowActions(
  s: McpServerStatus,
  projectId: string | null,
  run: (req: McpRequest) => unknown,
  edit: (s: McpServerStatus) => void,
): ServerRowActions {
  const ref = {scope: s.scope, ...(projectId ? {projectId} : {}), name: s.name};
  const own = projectId === null || s.scope === 'project';

  return {
    restart: () => void run({type: 'mcp.restart', ...ref}),
    signIn: () => void run({type: 'mcp.signIn', ...ref}),
    signOut: () => void run({type: 'mcp.signOut', ...ref}),
    toggle:
      own || s.disabledInProject || s.state !== 'disabled'
        ? () =>
            void run({
              type: 'mcp.setDisabled',
              ...ref,
              disabled: s.state !== 'disabled',
            })
        : undefined,
    edit: own ? () => edit(s) : undefined,
    remove: own
      ? () =>
          confirm(`Remove the MCP server "${s.name}"?`) &&
          void run({type: 'mcp.remove', ...ref})
      : undefined,
  };
}

/** Whether the "More" menu would show anything; an empty one opens as a blank sliver. */
function hasMenuItems(s: McpServerStatus, actions: ServerRowActions) {
  return (
    s.state === 'connected' ||
    (s.signedIn && s.state !== 'authorizing') ||
    Boolean(actions.edit) ||
    Boolean(actions.remove)
  );
}

const LINK =
  'cursor-pointer underline decoration-dotted underline-offset-2 hover:text-ink';

export type Tone = 'good' | 'attention' | 'bad' | 'quiet';

/** The same dot colours the provider cards use. */
const DOT_TONE: Record<Tone, StatusTone> = {
  good: 'good',
  attention: 'warn',
  bad: 'bad',
  quiet: 'idle',
};

/** What a server is doing, in words for someone who doesn't know what MCP is. */
function describe(s: McpServerStatus): {
  tone: Tone;
  label: string;
  hint?: string;
} {
  switch (s.state) {
    case 'connected':
      return {tone: 'good', label: 'Connected'};
    case 'starting':
      return {tone: 'quiet', label: 'Connecting…'};
    case 'idle':
      return {
        tone: 'quiet',
        label: 'Ready',
        hint: 'Connects when you send a message',
      };
    case 'disabled':
      return {
        tone: 'quiet',
        label: s.disabledInProject ? 'Off in this project' : 'Off',
      };
    case 'untrusted':
      return {tone: 'attention', label: 'Waiting for your approval'};
    case 'needs-auth':
      return {
        tone: s.error ? 'bad' : 'attention',
        label: s.error ? "Sign-in didn't finish" : 'Sign in to connect',
        hint: s.error ?? `n8n Loop needs your permission to use ${s.name}`,
      };
    case 'authorizing':
      return {tone: 'attention', label: 'Finish signing in in your browser'};
    case 'error':
      return {
        tone: 'bad',
        label: "Couldn't connect",
        hint: 'Check the address or command is right, then try again.',
      };
  }
}

/** The server's logo when the host found one, else what kind of server it is. */
function ServerIcon({
  server: s,
  onBroken,
}: {
  server: {icon?: string; config: McpServerConfig};
  onBroken?: () => void;
}) {
  const [broken, setBroken] = useState(false);

  if (s.icon && !broken) {
    return (
      <img
        src={s.icon}
        alt=""
        // Covers the tile. Logos are often a rounded mark on a transparent canvas, and a fill behind them shows through.
        className="absolute inset-0 size-full object-cover"
        onError={() => {
          setBroken(true);
          onBroken?.();
        }}
      />
    );
  }

  return s.config.url ? <GlobeIcon size={16} /> : <TerminalIcon size={16} />;
}

/** The tile holding a server's icon, dimmed when it's off. */
export function ServerTile({
  server: s,
  off,
  className,
}: {
  server: {icon?: string; config: McpServerConfig};
  off?: boolean;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const photo = Boolean(s.icon) && !broken;

  return (
    <ItemIcon
      className={cn(
        photo
          ? 'relative overflow-hidden bg-transparent'
          : // Like the provider avatars, so a server without a logo still looks finished.
            'border border-hairline-soft bg-surface text-ink',
        off && 'opacity-60 grayscale',
        className,
      )}
    >
      <ServerIcon server={s} onBroken={() => setBroken(true)} />
    </ItemIcon>
  );
}

export function ServerRow({
  server: s,
  actions,
  canSaveSecrets = false,
  readOnly = false,
  className,
}: {
  server: McpServerStatus;
  actions: ServerRowActions;
  /** Ask for missing `${NAME}` values right in the row. */
  canSaveSecrets?: boolean;
  /** Show the state only, with no buttons: another card is the place to act. */
  readOnly?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState<'tools' | 'details' | null>(null);
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [savingSecrets, setSavingSecrets] = useState(false);
  const asks =
    canSaveSecrets && !readOnly && s.state === 'error'
      ? (s.missingSecrets ?? []).map(name => ({name}))
      : [];

  const needsSecrets = asks.length > 0;

  const submitSecrets = async () => {
    setSavingSecrets(true);

    try {
      await saveSecrets(asks, secretValues);
      setSecretValues({});
      actions.restart();
    } finally {
      setSavingSecrets(false);
    }
  };

  const toggleOpen = (what: 'tools' | 'details') =>
    setOpen(o => (o === what ? null : what));

  const described = describe(s);
  // A missing token is something for the user to do, not a failure.
  const tone: Tone = needsSecrets ? 'attention' : described.tone;
  const label = needsSecrets
    ? asks.length === 1
      ? 'Needs a token'
      : 'Needs tokens'
    : described.label;

  const hint = needsSecrets
    ? 'Paste the value below. It is saved encrypted on this computer.'
    : described.hint;

  const off = s.state === 'disabled';
  const where =
    s.config.url ?? [s.config.command, ...(s.config.args ?? [])].join(' ');

  const toolCount = `${s.tools.length} ${s.tools.length === 1 ? 'tool' : 'tools'}`;

  const primary =
    s.state === 'needs-auth'
      ? {label: 'Sign in', run: actions.signIn}
      : s.state === 'error' && !needsSecrets
        ? {label: 'Try again', run: actions.restart}
        : null;

  return (
    <ItemRow className={className}>
      <ItemMain>
        <ServerTile server={s} off={off} />
        <ItemText>
          <ItemName className={off ? 'text-muted-ink' : undefined}>
            {s.name}
          </ItemName>
          <span className="flex min-w-0 items-center gap-1.5 type-caption text-muted-ink [--text-caption-size:11px]">
            <StatusDot
              tone={DOT_TONE[tone]}
              pulse={s.state === 'starting' || s.state === 'authorizing'}
            />
            <span
              className={cn('truncate', tone === 'bad' && 'text-error-ink')}
            >
              {label}
            </span>
            {(hint || s.overridesGlobal) && (
              <InfoHint size={12}>
                {hint}
                {hint && s.overridesGlobal && ' '}
                {s.overridesGlobal &&
                  `Replaces the ${s.name} server from settings in this project.`}
              </InfoHint>
            )}
            {s.state === 'error' && s.error && !needsSecrets && (
              <>
                <span aria-hidden>·</span>
                <button
                  type="button"
                  className={LINK}
                  aria-expanded={open === 'details'}
                  onClick={() => toggleOpen('details')}
                >
                  {open === 'details' ? 'Hide details' : 'Details'}
                </button>
              </>
            )}
            {s.state === 'connected' && s.tools.length > 0 && (
              <>
                <span aria-hidden>·</span>
                <button
                  type="button"
                  className={LINK}
                  aria-expanded={open === 'tools'}
                  onClick={() => toggleOpen('tools')}
                >
                  {open === 'tools' ? 'Hide tools' : toolCount}
                </button>
              </>
            )}
            {s.state === 'authorizing' && !readOnly && (
              <>
                <span aria-hidden>·</span>
                <button type="button" className={LINK} onClick={actions.signIn}>
                  Open it again
                </button>
              </>
            )}
          </span>
        </ItemText>
        {primary && !readOnly && (
          <Button size="sm" variant="outline" onClick={primary.run}>
            {primary.label}
          </Button>
        )}
        {actions.toggle && !readOnly && (
          <Switch
            checked={!off}
            aria-label={`${s.name} on`}
            onCheckedChange={actions.toggle}
          />
        )}
        {!readOnly && hasMenuItems(s, actions) && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title="More"
                  aria-label={`More for ${s.name}`}
                />
              }
            >
              <EllipsisIcon size={15} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              {s.state === 'connected' && (
                <DropdownMenuItem onClick={actions.restart}>
                  <RotateCwIcon />
                  Reconnect
                </DropdownMenuItem>
              )}
              {s.signedIn && s.state !== 'authorizing' && (
                <DropdownMenuItem onClick={actions.signOut}>
                  <LogOutIcon />
                  Sign out
                </DropdownMenuItem>
              )}
              {actions.edit && (
                <DropdownMenuItem onClick={actions.edit}>
                  <PencilIcon size={13} />
                  Edit
                </DropdownMenuItem>
              )}
              {actions.remove && (
                <DropdownMenuItem
                  variant="destructive"
                  onClick={actions.remove}
                >
                  <XIcon size={13} />
                  Remove
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </ItemMain>

      {needsSecrets && (
        <form
          className="ml-12 flex flex-col gap-2.5"
          onSubmit={e => {
            e.preventDefault();
            void submitSecrets();
          }}
        >
          <SecretFields
            asks={asks}
            values={secretValues}
            onChange={setSecretValues}
            disabled={savingSecrets}
          />
          <div>
            <Button
              type="submit"
              size="sm"
              disabled={
                savingSecrets || !asks.every(a => secretValues[a.name]?.trim())
              }
            >
              Save and connect
            </Button>
          </div>
        </form>
      )}

      {open === 'details' && s.error && (
        <pre className="ml-12 max-h-40 overflow-auto rounded-(--radius-control) bg-surface-card px-3 py-2 whitespace-pre-wrap font-mono text-[11px] text-error-ink">
          {where ? `${where}\n\n` : ''}
          {s.error}
        </pre>
      )}

      {open === 'tools' && <ToolList tools={s.tools} className="ml-12" />}
    </ItemRow>
  );
}
