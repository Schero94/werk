import {BotIcon, FactoryIcon} from 'lucide-react';
import type {ComponentProps, ReactNode} from 'react';

import {BrainIcon, SettingsIcon} from '@/components/icons';
import {cn} from '@/lib/utils';

export type RailView = 'chat' | 'factory' | 'memory' | 'settings';

/** The narrow column of app sections left of the sidebar. It stays when the sidebar is hidden. */
export function AppRail({
  view,
  onChat,
  onFactory,
  factoryBadge = 0,
  onMemory,
  onSettings,
}: {
  view: RailView;
  onChat: () => void;
  /** Absent while Factory's feature flag is off: the rail then has no Factory button. */
  onFactory?: () => void;
  /** Factory work waiting on the user, across projects. */
  factoryBadge?: number;
  onMemory: () => void;
  onSettings: () => void;
}) {
  return (
    // Transparent so the window shows through; the shorthand also clears the paper layers the mailchimp theme gives [data-chrome].
    <nav
      data-chrome="rail"
      aria-label="Sections"
      className="flex w-14 shrink-0 flex-col items-center gap-3 pt-2.5 [background:transparent]"
    >
      <RailButton
        active={view === 'chat'}
        onClick={onChat}
        label="Chat"
        icon={<BotIcon size={17} />}
      />
      {onFactory && (
        <RailButton
          active={view === 'factory'}
          onClick={onFactory}
          label="Factory"
          badge={factoryBadge}
          icon={<FactoryIcon size={17} />}
        />
      )}
      <RailButton
        active={view === 'memory'}
        onClick={onMemory}
        label="Memory"
        icon={<BrainIcon size={17} />}
      />
      <RailButton
        active={view === 'settings'}
        onClick={onSettings}
        label="Settings"
        icon={<SettingsIcon size={17} />}
      />
    </nav>
  );
}

/** A section: its icon on a tile, which lifts off the floor when it's the current one, and its name underneath. */
function RailButton({
  active,
  label,
  icon,
  badge = 0,
  className,
  ...props
}: ComponentProps<'button'> & {
  active: boolean;
  label: string;
  icon: ReactNode;
  badge?: number;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group/rail flex w-12 cursor-pointer flex-col items-center gap-0.75 text-muted-ink outline-none transition-colors duration-(--duration-fast) ease-(--ease-out) hover:text-ink',
        active && 'text-ink',
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          'relative flex size-8.5 items-center justify-center rounded-[9px] transition-[background-color,box-shadow] duration-(--duration-fast) ease-(--ease-out) group-hover/rail:bg-[color-mix(in_oklab,var(--color-floor-hover),var(--color-ink)_7%)] group-focus-visible/rail:outline-3 group-focus-visible/rail:outline-focus-ring group-focus-visible/rail:outline-solid',
          active &&
            'bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_9%)] shadow-(--shadow-card-edge) group-hover/rail:bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_13%)]',
        )}
      >
        {icon}
        {badge > 0 && (
          <span
            aria-label={`${badge} need you`}
            className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px]/none font-semibold text-white tabular-nums"
          >
            {badge}
          </span>
        )}
      </span>
      <span className="text-[10.5px]/3 font-medium">{label}</span>
    </button>
  );
}
