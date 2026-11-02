import {Menu as MenuPrimitive} from '@base-ui/react/menu';
import {CheckIcon, ChevronDownIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {cn} from '@/lib/utils';

export interface SettingsOption {
  value: string;
  label: string;
  /** Shown before the label, in the menu and on the trigger when it's the chosen one. */
  icon?: ReactNode;
}

/**
 * The picker on the right of a settings row: a filled pill whose chevron turns when open, and a floating menu
 * aligned to its right edge with a check on the chosen item.
 */
export function SettingsSelect({
  icon,
  label,
  title,
  small,
  value,
  onValueChange,
  disabled,
  options = [],
  groups,
  'aria-label': ariaLabel,
}: {
  icon?: ReactNode;
  label: ReactNode;
  title?: string;
  small?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  options?: SettingsOption[];
  groups?: {label: string; options: SettingsOption[]}[];
  'aria-label'?: string;
}) {
  const chosen = [...options, ...(groups ?? []).flatMap(g => g.options)].find(
    o => o.value === value,
  );

  const choose = (next: unknown) => {
    if (typeof next === 'string') onValueChange(next);
  };

  const items = (list: SettingsOption[]) => (
    <MenuPrimitive.RadioGroup value={value} onValueChange={choose}>
      {list.map(o => (
        <MenuPrimitive.RadioItem
          key={o.value}
          value={o.value}
          className="flex h-8 cursor-default items-center gap-2.5 rounded-(--radius-xs) pr-2 pl-2 type-small text-ink outline-hidden select-none data-highlighted:bg-surface-card [&_svg]:shrink-0"
        >
          {o.icon && <OptionIcon>{o.icon}</OptionIcon>}
          <span className="min-w-0 flex-1 truncate">{o.label}</span>
          <MenuPrimitive.RadioItemIndicator className="ml-4 flex">
            <CheckIcon size={14} className="text-ink" />
          </MenuPrimitive.RadioItemIndicator>
        </MenuPrimitive.RadioItem>
      ))}
    </MenuPrimitive.RadioGroup>
  );

  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        className={cn(
          'group/select inline-flex max-w-56 items-center gap-2 rounded-(--radius-control) bg-surface-card text-ink transition-colors duration-(--duration-fast) outline-none',
          'hover:bg-surface-strong focus-visible:outline-2 focus-visible:outline-ring data-popup-open:bg-surface-strong disabled:opacity-50',
          small
            ? 'h-7 pr-2 pl-1.5 type-caption'
            : 'h-8 pr-2.5 pl-2 type-small font-medium',
        )}
      >
        {(chosen?.icon ?? icon) && (
          <OptionIcon>{chosen?.icon ?? icon}</OptionIcon>
        )}
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDownIcon
          size={14}
          className="shrink-0 text-muted-ink transition-transform duration-(--duration-fast) group-data-popup-open/select:rotate-180"
        />
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner
          className="isolate z-50 outline-none"
          align="end"
          sideOffset={6}
        >
          <MenuPrimitive.Popup className="max-h-(--available-height) max-w-80 min-w-44 origin-(--transform-origin) overflow-y-auto rounded-(--radius-card) border border-hairline bg-surface p-1 shadow-md outline-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95">
            {options.length > 0 && items(options)}
            {groups?.map((g, i) => (
              <MenuPrimitive.Group
                key={g.label}
                className={cn(
                  (i > 0 || options.length > 0) &&
                    'mt-1 border-t border-hairline-soft pt-1',
                )}
              >
                <MenuPrimitive.GroupLabel className="px-2 pt-1.5 pb-1 type-caption text-muted-ink">
                  {g.label}
                </MenuPrimitive.GroupLabel>
                {items(g.options)}
              </MenuPrimitive.Group>
            ))}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/** A small tile holding an option's icon, like a swatch. */
function OptionIcon({children}: {children: ReactNode}) {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-(--radius-xs) border border-hairline bg-surface text-muted-ink">
      {children}
    </span>
  );
}
