import {
  type ChecksView,
  isOwnComment,
  type PrComment,
  type PrThread,
} from '@n8n-loop/protocol/host-api/checks';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import {CheckIcon} from 'lucide-react';
import {useState} from 'react';

import {oneOf, useStoredState} from '@/app/use-stored-state';
import {Markdown} from '@/components/markdown';
import {Button} from '@/components/ui/button';
import {Tabs, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {Textarea} from '@/components/ui/textarea';
import {useArtifacts} from '@/features/artifacts/context';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';

import {
  matchesThreadFilter,
  THREAD_FILTERS,
  type ThreadFilter,
} from './checks-pure';

type ActFn = (fn: (place: Place) => Promise<ChecksView>) => Promise<boolean>;

/** One comment in a review thread: its author and body, editable and deletable when it's the viewer's own. */
function CommentRow({
  comment,
  mine,
  act,
}: {
  comment: PrComment;
  mine: boolean;
  act: ActFn;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(comment.body);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    const ok = await act(p => host.editPrComment(p, comment.id, body));
    setBusy(false);
    if (ok) setEditing(false);
  };

  const remove = () => {
    if (confirm("Delete this comment? This can't be undone."))
      void act(p => host.deletePrComment(p, comment.id));
  };

  return (
    <li>
      <div className="flex items-baseline gap-1.5">
        <span className="type-small font-semibold text-ink">
          {comment.author ?? 'Someone'}
        </span>
        <span className="type-caption text-muted-ink">
          {relativeTime(new Date(comment.createdAt).getTime())}
        </span>
        {mine && !editing && (
          <span className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => {
                setText(comment.body);
                setEditing(true);
              }}
              className="type-caption text-muted-ink hover:text-ink"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={remove}
              className="type-caption text-muted-ink hover:text-ink"
            >
              Delete
            </button>
          </span>
        )}
      </div>
      {editing ? (
        <div className="mt-1 flex flex-col gap-1.5">
          <Textarea
            value={text}
            onChange={e => setText(e.target.value)}
            className="min-h-8 text-sm"
          />
          <div className="flex gap-1.5">
            <Button
              size="sm"
              disabled={!text.trim() || busy}
              onClick={() => void save()}
            >
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="type-small text-ink">
          <Markdown text={comment.body} skipHtml />
        </div>
      )}
    </li>
  );
}

/** One review thread: its comments, a reply box, and a resolve button when it's still open. */
function Thread({
  pr,
  thread,
  viewer,
  act,
}: {
  pr: number;
  thread: PrThread;
  viewer: string | null;
  act: ActFn;
}) {
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const {openFile} = useArtifacts();
  const first = thread.comments[0];

  const send = async () => {
    const body = reply.trim();
    const id = first?.id;
    if (!body || !id) return;
    setSending(true);
    const ok = await act(p => host.replyToPrComment(p, pr, id, body));
    setSending(false);
    if (ok) setReply('');
  };

  const path = thread.path;

  return (
    <li className="rounded-xs border border-hairline-soft px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        {path &&
          (openFile ? (
            <button
              type="button"
              onClick={() => openFile(path)}
              className="truncate type-caption text-muted-ink hover:text-ink hover:underline"
            >
              {path}
            </button>
          ) : (
            <span className="truncate type-caption text-muted-ink">{path}</span>
          ))}
        {!thread.resolved && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => void act(p => host.resolvePrThread(p, thread.id))}
          >
            <CheckIcon size={12} />
            Resolve
          </Button>
        )}
        {thread.resolved && (
          <span className="type-caption text-muted-ink">Resolved</span>
        )}
      </div>
      <ul className="mt-1 flex flex-col gap-2">
        {thread.comments.map(c => (
          <CommentRow
            key={c.id}
            comment={c}
            mine={isOwnComment(c.author, viewer)}
            act={act}
          />
        ))}
      </ul>
      {!thread.resolved && (
        <div className="mt-1.5 flex items-end gap-1.5">
          <Textarea
            value={reply}
            onChange={e => setReply(e.target.value)}
            placeholder="Reply…"
            className="min-h-8 text-sm"
          />
          <Button
            size="sm"
            disabled={!reply.trim() || sending}
            onClick={() => void send()}
          >
            Reply
          </Button>
        </div>
      )}
    </li>
  );
}

/** The pull request's review threads: comments on the diff, each repliable and resolvable, filtered by resolution. */
export function ReviewThreads({
  pr,
  threads,
  viewer,
  act,
}: {
  /** The pull request's number: replies go to the one shown. */
  pr: number;
  threads: PrThread[];
  viewer: string | null;
  act: ActFn;
}) {
  const [filter, setFilter] = useStoredState<ThreadFilter>(
    'rokura.checks.commentFilter',
    'unresolved',
    oneOf(THREAD_FILTERS),
  );

  if (threads.length === 0) return null;

  const counts = {
    unresolved: threads.filter(t => !t.resolved).length,
    resolved: threads.filter(t => t.resolved).length,
    all: threads.length,
  };

  const visible = threads.filter(t => matchesThreadFilter(filter, t));

  return (
    <div className="flex flex-col gap-2 px-2 py-1">
      <Tabs value={filter} onValueChange={v => setFilter(v as ThreadFilter)}>
        <TabsList>
          <TabsTrigger value="unresolved">
            Unresolved ({counts.unresolved})
          </TabsTrigger>
          <TabsTrigger value="resolved">
            Resolved ({counts.resolved})
          </TabsTrigger>
          <TabsTrigger value="all">All ({counts.all})</TabsTrigger>
        </TabsList>
      </Tabs>
      {visible.length === 0 ? (
        <p className="px-1 py-2 type-caption text-muted-ink">No comments.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map(t => (
            <Thread key={t.id} pr={pr} thread={t} viewer={viewer} act={act} />
          ))}
        </ul>
      )}
    </div>
  );
}
