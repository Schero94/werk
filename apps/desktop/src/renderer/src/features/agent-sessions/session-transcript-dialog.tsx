import type {
  AgentSession,
  AgentSessionTranscriptEntry,
} from '@n8n-loop/protocol/host-api/agent-sessions';
import {useEffect, useState} from 'react';

import {Markdown} from '@/components/markdown';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {local as localApi} from '@/lib/host';

const ROLE_LABEL: Record<AgentSessionTranscriptEntry['role'], string> = {
  user: 'You',
  assistant: 'Assistant',
  tool: 'Tool',
};

/** Shows a session's conversation: user/assistant text, with each tool call collapsed to one line. */
export function SessionTranscriptDialog({
  session,
  onClose,
}: {
  session: AgentSession | null;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<AgentSessionTranscriptEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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

  return (
    <Dialog open={session !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{session?.title}</DialogTitle>
          {truncated && (
            <DialogDescription>
              This session is long; showing only the first part of the
              conversation.
            </DialogDescription>
          )}
        </DialogHeader>
        {error && <p className="type-small text-destructive">{error}</p>}
        {loading && !error && (
          <p className="type-small text-muted-ink">Loading…</p>
        )}
        {!loading && !error && (
          <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
            {entries.length === 0 && (
              <p className="type-small text-muted-ink">Nothing to show.</p>
            )}
            {entries.map((entry, i) => (
              <div key={i}>
                <div className="type-caption-strong text-muted-soft uppercase">
                  {ROLE_LABEL[entry.role]}
                </div>
                {entry.role === 'tool' ? (
                  <p className="type-small text-muted-ink italic">
                    {entry.text}
                  </p>
                ) : (
                  <Markdown text={entry.text} />
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
