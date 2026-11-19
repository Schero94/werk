import type {AgentSession} from '@n8n-loop/protocol/host-api/agent-sessions';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import {FolderOpenIcon, PlayIcon} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';

import {CopyButton} from '@/components/copy-button';
import {EmptyState} from '@/components/empty-state';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {VirtualRows} from '@/components/virtual-rows';
import {local as localApi} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';

import {resumeCommand} from './resume-command';
import {SessionTranscriptDialog} from './session-transcript-dialog';
import {useAgentSessions} from './use-agent-sessions';

/** A session's own id plus its agent: matches land by this pair, since the two agents' ids share no namespace. */
function matchKey(agent: AgentSession['agent'], id: string): string {
  return `${agent}:${id}`;
}

/** How long to wait after typing stops before searching session bodies on the host. */
const SEARCH_DEBOUNCE_MS = 250;

/** Each row shows a title line and a meta line. */
const ROW_HEIGHT = 48;

const AGENT_LABEL: Record<AgentSession['agent'], string> = {
  claude: 'Claude Code',
  codex: 'Codex',
};

function SessionRow({
  session,
  snippet,
  onRun,
  onOpen,
}: {
  session: AgentSession;
  /** The matching text from a content search, shown under the meta line. */
  snippet?: string;
  onRun?: (command: string) => void;
  onOpen: (session: AgentSession) => void;
}) {
  const command = onRun && resumeCommand(session);

  return (
    <div className="group flex items-center gap-2 rounded px-2 py-1.5 hover:bg-surface-card">
      <button
        type="button"
        aria-label="Open session"
        className="min-w-0 flex-1 text-left"
        onClick={() => onOpen(session)}
      >
        <div className="truncate type-small-strong text-ink">
          {session.title}
        </div>
        <div className="flex items-center gap-1.5 type-caption text-muted-soft">
          <span>{AGENT_LABEL[session.agent]}</span>
          <span>·</span>
          <span>{relativeTime(new Date(session.updatedAt).getTime())}</span>
        </div>
        {snippet && (
          <div className="truncate type-caption text-muted-soft italic">
            {snippet}
          </div>
        )}
      </button>
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        {command && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Resume in a new terminal tab"
                  onClick={() => onRun(command)}
                />
              }
            >
              <PlayIcon />
            </TooltipTrigger>
            <TooltipContent>Resume</TooltipContent>
          </Tooltip>
        )}
        <CopyButton
          text={session.id}
          label="Copy session id"
          className="opacity-100"
        />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Reveal file"
                onClick={() =>
                  void localApi()?.revealAgentSessionFile(session.filePath)
                }
              />
            }
          >
            <FolderOpenIcon />
          </TooltipTrigger>
          <TooltipContent>Reveal file</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

/** The right panel's Agents tab: past sessions of coding agents (Claude Code, Codex, …) in the project. */
export function AgentSessionsPanel(props: {
  place: Place | null;
  /** Whether the tab is in front. */
  active: boolean;
  /** Runs a command (resuming a session) in a new terminal tab of the checkout; absent without a local host. */
  onRun?: (command: string) => void;
}) {
  const {place, active, onRun} = props;
  const [scope, setScope] = useState<'checkout' | 'all'>('checkout');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Map<string, string>>(new Map());
  const [open, setOpen] = useState<AgentSession | null>(null);
  const {sessions, error} = useAgentSessions(place, scope, active);

  // Body content search, on the host: debounced, and cleared as soon as the query is empty.
  useEffect(() => {
    const q = query.trim();
    const api = localApi();

    if (!place || !api || !q) {
      setMatches(new Map());

      return undefined;
    }

    // A search takes seconds; one started for an older query mustn't land over a newer one.
    let stale = false;

    const timer = setTimeout(() => {
      void api
        .searchAgentSessions(place, scope, q)
        .then(results => {
          if (!stale)
            setMatches(
              new Map(results.map(r => [matchKey(r.agent, r.id), r.snippet])),
            );
        })
        .catch(() => {
          if (!stale) setMatches(new Map());
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [place, scope, query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    return q
      ? sessions.filter(
          s =>
            s.title.toLowerCase().includes(q) ||
            matches.has(matchKey(s.agent, s.id)),
        )
      : sessions;
  }, [sessions, query, matches]);

  if (!place)
    return (
      <p className="px-4 py-2 type-small text-muted-ink">
        No checkout is open.
      </p>
    );

  if (!localApi())
    return (
      <p className="px-4 py-2 type-small text-muted-ink">
        Agent sessions need a host running on this computer.
      </p>
    );

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-col gap-2 px-2 pb-2">
        <Input
          placeholder="Search sessions"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <label className="flex items-center gap-2 px-1 type-small text-muted-ink">
          <Switch
            checked={scope === 'all'}
            onCheckedChange={checked => setScope(checked ? 'all' : 'checkout')}
          />
          All sessions on this machine
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {error && (
          <p className="px-2 py-2 type-small text-destructive">{error}</p>
        )}
        {!error && filtered.length === 0 && (
          <EmptyState
            title="No sessions"
            detail="Sessions you resume with Claude Code or Codex in this checkout will show up here."
          />
        )}
        <VirtualRows
          rows={filtered}
          rowHeight={query.trim() ? ROW_HEIGHT + 16 : ROW_HEIGHT}
          rowKey={s => `${s.agent}:${s.id}`}
          renderRow={s => (
            <SessionRow
              session={s}
              snippet={matches.get(matchKey(s.agent, s.id))}
              onRun={onRun}
              onOpen={setOpen}
            />
          )}
        />
      </div>
      <SessionTranscriptDialog session={open} onClose={() => setOpen(null)} />
    </div>
  );
}
