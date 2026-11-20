import {GitMergeIcon} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {
  CommandFooter,
  CommandItem,
  CommandLabel,
  CommandMeta,
  commandPanelClass,
} from '@/components/ui/command';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';

import type {PlaceAction} from './place-actions';
import {SidebarAction} from './sidebar-parts';

/** A place's actions as popover rows, for a command picker; `at` is the keyboard-highlighted one, if any. */
export function ActionRows({
  actions,
  at,
  first = 0,
  onHover,
  onRun,
}: {
  actions: PlaceAction[];
  at: number;
  /** The first row's index among the picker's rows. */
  first?: number;
  onHover: (i: number) => void;
  onRun: (a: PlaceAction) => void;
}): ReactNode {
  return actions.map((a, n) => {
    const i = first + n;

    return (
      <CommandItem
        key={a.key}
        data-item={i}
        active={i === at}
        disabled={!!a.blocked}
        data-disabled={a.blocked ? '' : undefined}
        title={a.blocked ?? a.label}
        onMouseMove={() => i !== at && onHover(i)}
        onClick={() => onRun(a)}
      >
        <a.icon size={14} className="shrink-0 text-muted-ink" />
        <span className="min-w-0 flex-1 truncate">{a.label}</span>
        {a.hint && <CommandMeta>{a.hint}</CommandMeta>}
      </CommandItem>
    );
  });
}

/**
 * A place's git actions, as a hover action on its row that opens a small command picker, like Local's branch picker:
 * arrows to move, Enter to run. Nothing to show without actions.
 */
export function PlaceActionsPicker({
  name,
  actions,
}: {
  name: string;
  actions: PlaceAction[];
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  if (actions.length === 0) return null;
  const at = Math.min(active, actions.length - 1);

  const run = (a: PlaceAction | undefined) => {
    if (!a || a.blocked) return;
    setOpen(false);
    a.act();
  };

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next);
        // Start on the first action that can run.
        if (next)
          setActive(
            Math.max(
              0,
              actions.findIndex(a => !a.blocked),
            ),
          );
      }}
    >
      <PopoverTrigger
        render={
          <SidebarAction
            title={`Git actions for ${name}`}
            aria-label={`Git actions for ${name}`}
          />
        }
      >
        <GitMergeIcon size={14} />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className={commandPanelClass}
      >
        <div
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the panel itself takes the arrow keys.
          tabIndex={0}
          autoFocus
          className="p-1 outline-hidden"
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((at + step + actions.length) % actions.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(actions[at]);
            }
          }}
        >
          <CommandLabel>{name}</CommandLabel>
          <ActionRows
            actions={actions}
            at={at}
            onHover={setActive}
            onRun={run}
          />
        </div>
        <CommandFooter
          keys={[
            ['↵', 'Run'],
            ['esc', 'Close'],
          ]}
        />
      </PopoverContent>
    </Popover>
  );
}
