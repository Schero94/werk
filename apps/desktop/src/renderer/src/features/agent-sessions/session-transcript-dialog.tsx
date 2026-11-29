import type {
  AgentSession,
  AgentSessionAgent,
  AgentSessionTranscriptEntry,
} from '@n8n-loop/protocol/host-api/agent-sessions';
import {
  CheckIcon,
  CopyIcon,
  FolderOpenIcon,
  PlayIcon,
  WrenchIcon,
} from 'lucide-react';
import {type ReactElement, useEffect, useState} from 'react';

import {Markdown} from '@/components/markdown';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {local as localApi} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';

import {shortCwd} from './agent-sessions-pure';
import {resumeCommand} from './resume-command';

const AGENT_LABEL: Record<AgentSessionAgent, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
};

type TranscriptItem =
  | {kind: 'message'; role: 'user' | 'assistant'; text: string}
  | {kind: 'tools'; tools: string[]};

/** Collapse consecutive tool entries into a single compact row so long tool runs don't drown out the conversation. */
function groupTranscriptEntries(
  entries: AgentSessionTranscriptEntry[],
): TranscriptItem[] {
  const items: TranscriptItem[] = [];

  for (const entry of entries) {
    if (entry.role === 'tool') {
      const prev = items.at(-1);

      if (prev?.kind === 'tools') {
        prev.tools.push(entry.text);
      } else {
        items.push({kind: 'tools', tools: [entry.text]});
      }
    } else {
      items.push({kind: 'message', role: entry.role, text: entry.text});
    }
  }

  return items;
}

/** Shows an ADE session's conversation: user prompts, assistant replies, and collapsed tool runs, with actions to resume or inspect. */
export function SessionTranscriptDialog({
  session,
  onClose,
  onRun,
}: {
  session: AgentSession | null;
  onClose: () => void;
  onRun?: (command: string) => void;
}): ReactElement {
  const [entries, setEntries] = useState<AgentSessionTranscriptEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!session) return;
    const api = localApi();
    if (!api) return;

    setLoading(true);
    setError(null);

    api
      .readAgentSessionTranscript(session.filePath, session.agent)
      .then(transcript => {
        setEntries(transcript.entries);
        setTruncated(transcript.truncated);
      })
      .catch(err => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [session]);

  const command = session && onRun ? resumeCommand(session) : null;
  const cwd = session ? shortCwd(session.cwd) : null;
  const items = groupTranscriptEntries(entries);

  return (
    <Dialog open={session !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent flush className="flex max-h-[80vh] flex-col sm:max-w-2xl">
        <DialogHeader className="shrink-0 gap-1.5 border-b border-hairline-soft px-5 pt-4 pb-3.5 pr-12">
          <DialogTitle className="truncate text-[14px] font-semibold text-ink">
            {session?.title}
          </DialogTitle>
          {session && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-soft">
              <span className="rounded-(--radius-xs) bg-sidebar px-1.5 py-[1px] text-[10.5px] font-medium text-muted-ink">
                {AGENT_LABEL[session.agent]}
              </span>
              <span className="font-mono text-[10.5px] tabular-nums">
                {relativeTime(new Date(session.updatedAt).getTime())}
              </span>
              {cwd && (
                <>
                  <span aria-hidden>·</span>
                  <span
                    title={session.cwd ?? undefined}
                    className="truncate font-mono text-[10.5px]"
                  >
                    {cwd}
                  </span>
                </>
              )}
            </div>
          )}
          {truncated && (
            <DialogDescription className="mt-1 text-[11.5px] text-muted-soft">
              Long session — showing the beginning of the conversation.
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && <p className="type-small text-destructive">{error}</p>}
          {loading && !error && (
            <p className="py-6 text-center text-[12px] text-muted-soft">
              Loading transcript…
            </p>
          )}
          {!loading && !error && items.length === 0 && (
            <p className="py-6 text-center text-[12px] text-muted-soft">
              No messages in this session.
            </p>
          )}
          {!loading && !error && items.length > 0 && (
            <div className="flex flex-col gap-4">
              {items.map((item, i) => {
                if (item.kind === 'tools') {
                  return (
                    <div
                      key={i}
                      className="flex flex-wrap items-center gap-1.5 pl-0.5 text-[11px] text-muted-soft"
                    >
                      <WrenchIcon size={11} className="shrink-0 opacity-70" />
                      {item.tools.map((tool, j) => (
                        <span
                          key={j}
                          className="rounded-(--radius-xs) bg-sidebar px-1.5 py-[1px] font-mono text-[10.5px] text-muted-ink"
                        >
                          {tool}
                        </span>
                      ))}
                    </div>
                  );
                }

                if (item.role === 'user') {
                  return (
                    <div key={i} className="flex justify-end">
                      <div className="max-w-[85%] rounded-(--radius-md) bg-sidebar px-3.5 py-2 text-[12.5px] text-ink">
                        <Markdown text={item.text} />
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={i} className="min-w-0 text-[12.5px] text-body">
                    <Markdown text={item.text} />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {session && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-hairline-soft px-4 py-2.5">
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-[11.5px] text-muted-ink hover:text-ink"
                onClick={() => {
                  void navigator.clipboard.writeText(session.id);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1200);
                }}
              >
                {copied ? (
                  <CheckIcon size={12} className="text-diff-insert-ink" />
                ) : (
                  <CopyIcon size={12} />
                )}
                <span>{copied ? 'Copied ID' : 'Copy ID'}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-[11.5px] text-muted-ink hover:text-ink"
                onClick={() =>
                  void localApi()?.revealAgentSessionFile(session.filePath)
                }
              >
                <FolderOpenIcon size={12} />
                <span>Reveal file</span>
              </Button>
            </div>
            {command && onRun && (
              <Button
                variant="default"
                size="sm"
                className="h-7 gap-1.5 px-3 text-[11.5px]"
                onClick={() => {
                  onRun(command);
                  onClose();
                }}
              >
                <PlayIcon size={11} />
                <span>Resume in terminal</span>
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
