import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {MessagesSquareIcon} from 'lucide-react';

import {ChevronRightIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';

/** Where a thread another thread's agent started came from, linking back to it; like an automation run's banner. */
export function StartedByThread({
  parentId,
  threads,
  onOpen,
}: {
  parentId: string;
  threads: readonly ThreadSummary[];
  onOpen: (threadId: string) => void;
}) {
  const parent = threads.find(t => t.id === parentId);

  return (
    <div className="flex flex-col">
      <Button
        variant="outline"
        size="xs"
        className="max-w-full self-center"
        disabled={!parent}
        onClick={() => onOpen(parentId)}
      >
        <MessagesSquareIcon size={12} />
        <span className="min-w-0 truncate">
          {parent
            ? `Started by ${parent.title}`
            : 'Started by a deleted thread'}
        </span>
        {parent && <ChevronRightIcon size={11} />}
      </Button>
    </div>
  );
}
