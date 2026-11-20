import type {AutomationsView} from '@n8n-loop/protocol/host-api/automations';
import {CalendarClockIcon} from 'lucide-react';

import {ChevronRightIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';

import {when} from './run-format';

/** The one thing a run's thread adds over any other thread: where it came from, linking back to the automation. */
export function StartedBy({
  threadId,
  automationId,
  view,
  onOpen,
}: {
  threadId: string;
  automationId: string;
  view: AutomationsView | null;
  onOpen: (automationId: string) => void;
}) {
  const automation = view?.automations.find(a => a.id === automationId);
  const run = view?.runs.find(r => r.threadId === threadId);

  return (
    <div className="flex flex-col">
      <Button
        variant="outline"
        size="xs"
        className="self-center"
        disabled={!automation}
        onClick={() => onOpen(automationId)}
      >
        <CalendarClockIcon size={12} />
        {automation
          ? `Started by ${automation.name}${run ? ` · ${when(run.startedAt)}` : ''}`
          : 'Started by a deleted automation'}
        {automation && <ChevronRightIcon size={11} />}
      </Button>
    </div>
  );
}
