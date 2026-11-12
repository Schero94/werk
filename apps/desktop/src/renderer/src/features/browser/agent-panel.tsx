import {ArrowUpIcon, CheckCircle2Icon, MessageSquareIcon} from 'lucide-react';
import {useState} from 'react';

import {Markdown} from '@/components/markdown';
import {Button} from '@/components/ui/button';
import {
  type Answer,
  ApprovalCard,
  type Item,
  ProposalCard,
  QuestionCard,
} from '@/features/transcript';

type ApprovalItem = Extract<Item, {kind: 'approval'}>;
type ToolItem = Extract<Item, {kind: 'tool'}>;

/** What the agent needs from the user right now, judged from the thread's transcript. */
export type AgentAsk =
  | {kind: 'waiting'; pending: ApprovalItem[]; calls: Map<string, ToolItem>}
  | {kind: 'done'; id: string; text: string};

/**
 * What a browser tab beside the conversation should put in front of the user: what the agent is stopped on (approvals
 * and questions), or, once its turn finished, its closing message. Null while it works or has nothing to say.
 */
export function agentAsk(
  items: readonly Item[],
  running: boolean,
): AgentAsk | null {
  const pending = items.filter(
    (i): i is ApprovalItem => i.kind === 'approval' && i.status === 'pending',
  );

  if (pending.length > 0) {
    const calls = new Map(
      items.flatMap(i => (i.kind === 'tool' ? [[i.id, i] as const] : [])),
    );

    return {kind: 'waiting', pending, calls};
  }

  if (running) return null;
  // The latest turn: everything after the last message the user sent.
  const start = items.findLastIndex(i => i.kind === 'user');
  const turn = start < 0 ? [] : items.slice(start + 1);
  if (!turn.some(i => i.kind === 'turn-end')) return null;
  const said = turn.findLast(i => i.kind === 'assistant');

  return said?.kind === 'assistant' && said.text.trim()
    ? {kind: 'done', id: said.id, text: said.text}
    : null;
}

/**
 * A column beside the browser's page with what the agent needs from the user, so they can act without leaving the
 * page: the same approval and question cards as the conversation, or its closing message with a reply box.
 */
export function AgentPanel({
  ask,
  onAnswer,
  onReply,
  onOpenChat,
  onDismiss,
}: {
  ask: AgentAsk;
  onAnswer: Answer;
  /** Sends a message in the thread; absent while it can't take one. */
  onReply?: (text: string) => void;
  onOpenChat: () => void;
  onDismiss: () => void;
}) {
  const [reply, setReply] = useState('');

  const submit = () => {
    const text = reply.trim();
    if (!text || !onReply) return;
    onReply(text);
    setReply('');
  };

  return (
    <aside
      aria-label="Agent"
      className="flex w-[360px] shrink-0 flex-col overflow-hidden rounded-[10px] bg-surface shadow-(--shadow-md) ring-1 ring-hairline-soft"
    >
      <div className="flex items-center gap-2 border-b border-hairline-soft px-3 py-2">
        {ask.kind === 'waiting' ? (
          <MessageSquareIcon size={14} className="shrink-0 text-attention" />
        ) : (
          <CheckCircle2Icon size={14} className="shrink-0 text-success-ink" />
        )}
        <span className="min-w-0 flex-1 truncate type-small font-medium text-ink">
          {ask.kind === 'waiting'
            ? ask.pending.length > 1
              ? `The agent needs you (${ask.pending.length})`
              : 'The agent needs you'
            : 'The agent finished'}
        </span>
        <button
          type="button"
          onClick={onOpenChat}
          className="shrink-0 cursor-pointer type-caption text-muted-ink hover:text-ink"
        >
          Open chat
        </button>
        {ask.kind === 'done' && (
          <button
            type="button"
            onClick={onDismiss}
            className="shrink-0 cursor-pointer type-caption text-muted-ink hover:text-ink"
          >
            Hide
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {ask.kind === 'waiting' ? (
          <div className="flex flex-col gap-3">
            {ask.pending.map(item =>
              item.action.kind === 'question' ? (
                <QuestionCard key={item.id} item={item} onAnswer={onAnswer} />
              ) : item.action.kind === 'app' ? (
                <ProposalCard
                  key={item.id}
                  item={item}
                  call={item.callId ? ask.calls.get(item.callId) : undefined}
                  onAnswer={onAnswer}
                />
              ) : (
                <ApprovalCard key={item.id} item={item} onAnswer={onAnswer} />
              ),
            )}
          </div>
        ) : (
          <div className="text-[13.5px] leading-[1.6] wrap-break-word text-body-strong">
            <Markdown text={ask.text} />
          </div>
        )}
      </div>

      {ask.kind === 'done' && onReply && (
        <form
          className="flex items-end gap-2 border-t border-hairline-soft p-2"
          onSubmit={e => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            aria-label="Reply to the agent"
            value={reply}
            rows={2}
            placeholder="Reply to the agent…"
            className="min-h-0 flex-1 resize-none bg-transparent px-1 type-small text-ink outline-none placeholder:text-muted-soft"
            onChange={e => setReply(e.target.value)}
            onKeyDown={e => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <Button
            type="submit"
            size="icon-sm"
            aria-label="Send"
            disabled={!reply.trim()}
          >
            <ArrowUpIcon size={14} />
          </Button>
        </form>
      )}
    </aside>
  );
}
