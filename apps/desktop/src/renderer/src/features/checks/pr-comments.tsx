import type {ChecksView, PrComment} from '@n8n-loop/protocol/host-api/checks';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import {useState} from 'react';

import {Markdown} from '@/components/markdown';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';

/** The pull request's top-level comments, and a box at the bottom to post a new one. */
export function PrComments({
  pr,
  comments,
  act,
}: {
  /** The pull request's URL: comments go to the one shown, even after the checkout moves to another repository. */
  pr: string;
  comments: PrComment[];
  act: (fn: (place: Place) => Promise<ChecksView>) => Promise<boolean>;
}) {
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  const send = async () => {
    const text = body.trim();
    if (!text) return;
    setSending(true);
    const ok = await act(p => host.postPrComment(p, pr, text));
    setSending(false);
    if (ok) setBody('');
  };

  return (
    <div className="flex flex-col gap-2 border-t border-hairline-soft px-2 py-2">
      {comments.length > 0 && (
        <ul className="flex flex-col gap-2 px-1">
          {comments.map(c => (
            <li key={c.id}>
              <div className="flex items-baseline gap-1.5">
                <span className="type-small font-semibold text-ink">
                  {c.author ?? 'Someone'}
                </span>
                <span className="type-caption text-muted-ink">
                  {relativeTime(new Date(c.createdAt).getTime())}
                </span>
              </div>
              <div className="type-small text-ink">
                <Markdown text={c.body} skipHtml />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-1.5 px-1">
        <Textarea
          value={body}
          onChange={e => setBody(e.target.value)}
          placeholder="Comment…"
          className="min-h-8 text-sm"
        />
        <Button
          size="sm"
          disabled={!body.trim() || sending}
          onClick={() => void send()}
        >
          Comment
        </Button>
      </div>
    </div>
  );
}
