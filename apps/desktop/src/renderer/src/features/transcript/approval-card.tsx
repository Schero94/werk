import {useState} from 'react';

import {CodePre} from '@/components/code-block';
import {CheckIcon, ShieldIcon, TerminalIcon, XIcon} from '@/components/icons';
import {
  ProposalActions,
  ProposalBody,
  ProposalFrame,
  ProposalHeader,
} from '@/components/proposal-card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {McpLogo} from '@/features/mcp';
import {cn} from '@/lib/utils';

import type {Answer, Item} from './transcript-reducer';

export function ApprovalCard({
  item,
  onAnswer,
}: {
  item: Extract<Item, {kind: 'approval'}>;
  onAnswer: Answer;
}) {
  const [note, setNote] = useState('');
  const {action} = item;
  const pending = item.status === 'pending';
  // App proposals and questions have their own cards; see ProposalCard and QuestionCard.
  if (action.kind === 'app' || action.kind === 'question') return null;

  const reject = () => onAnswer(item.id, false, note.trim() || undefined);

  return (
    <ProposalFrame
      settled={!pending}
      className={cn(item.status === 'rejected' && 'opacity-65')}
    >
      <ProposalBody className={cn(!pending && 'py-3')}>
        <ProposalHeader
          icon={
            action.kind === 'exec' ? (
              <TerminalIcon size={12} />
            ) : action.kind === 'mcp' ? (
              <McpLogo server={action.server} size={14} />
            ) : (
              <ShieldIcon size={12} />
            )
          }
          eyebrow={pending ? 'Needs your approval' : undefined}
          title={
            <span className="block truncate">
              {action.kind === 'exec'
                ? pending
                  ? 'Run this command?'
                  : 'Command'
                : action.kind === 'mcp'
                  ? `${pending ? 'Use' : 'Used'} ${action.tool} from ${action.server}${pending ? '?' : ''}`
                  : `${pending ? 'Apply' : 'Change to'} ${action.path}`}
            </span>
          }
          aside={!pending && <Outcome approved={item.status === 'approved'} />}
        />
        {action.kind === 'exec' ? (
          <CodePre className="px-2.5 py-2">{action.command}</CodePre>
        ) : action.kind === 'mcp' ? (
          <CodePre className="max-h-60 overflow-auto px-2.5 py-2">
            {JSON.stringify(action.input, null, 2)}
          </CodePre>
        ) : (
          <CodePre className="max-h-80 overflow-auto px-2.5 py-2">
            {action.preview.split('\n').map((line, i) => (
              <div
                // oxlint-disable-next-line react/no-array-index-key -- diff lines repeat and never reorder
                key={i}
                className={cn(
                  line.startsWith('+ ') && 'bg-success-soft text-success-ink',
                  line.startsWith('- ') && 'bg-error-soft text-error-ink',
                )}
              >
                {line}
              </div>
            ))}
          </CodePre>
        )}
      </ProposalBody>
      {pending && (
        <ProposalActions
          leading={
            <Input
              className="h-7 min-w-0 flex-1 bg-surface"
              placeholder="Tell the agent what to do instead (optional)"
              value={note}
              onChange={e => setNote(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && reject()}
            />
          }
        >
          <Button variant="outline" size="sm" onClick={reject}>
            Reject
          </Button>
          <Button size="sm" onClick={() => onAnswer(item.id, true)} autoFocus>
            Approve
          </Button>
        </ProposalActions>
      )}
    </ProposalFrame>
  );
}

function Outcome({approved}: {approved: boolean}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium',
        approved
          ? 'bg-success-soft text-success-ink'
          : 'bg-surface-card text-muted-ink',
      )}
    >
      {approved ? <CheckIcon size={11} /> : <XIcon size={11} />}
      {approved ? 'Approved' : 'Rejected'}
    </span>
  );
}
