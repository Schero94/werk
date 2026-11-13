import type {ToolTab} from '@n8n-loop/protocol/host-api/types';
import {RotateCcwIcon} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {TerminalView} from '@/features/terminal';
import {cn} from '@/lib/utils';

/**
 * What the checkout's tool tabs show. Every tab stays mounted while its checkout is open, so switching between tabs
 * and the conversation keeps each one's scrollback and state; only the active one is visible.
 */
export function ToolView({
  tabs,
  activeId,
  onRestart,
  className,
}: {
  tabs: ToolTab[];
  activeId: string | null;
  onRestart: (id: string) => void;
  className?: string;
}) {
  return (
    // No background of its own: tabs sit on the same paper as the conversation. Clipped, so a tab's content can never
    // push the window into scrolling.
    <div className={cn('overflow-hidden', className)}>
      {tabs.map(t => (
        <div
          key={t.id}
          className={cn('absolute inset-0', t.id !== activeId && 'hidden')}
        >
          <TabContent
            tab={t}
            active={t.id === activeId}
            onRestart={() => onRestart(t.id)}
          />
        </div>
      ))}
    </div>
  );
}

/** One tab's content, by kind. */
function TabContent({
  tab,
  active,
  onRestart,
}: {
  tab: ToolTab;
  active: boolean;
  onRestart: () => void;
}) {
  switch (tab.kind) {
    case 'terminal':
      return (
        <>
          {/* Keyed by shell, so a restart gets a fresh screen. */}
          <TerminalView
            key={tab.terminalId}
            id={tab.terminalId}
            active={active}
          />
          {tab.exited && (
            <Button
              variant="outline"
              size="sm"
              className="absolute right-4 bottom-4 gap-1.5"
              onClick={onRestart}
            >
              <RotateCcwIcon size={13} />
              Restart shell
            </Button>
          )}
        </>
      );
  }
}
