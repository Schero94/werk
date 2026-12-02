import {Combobox} from '@base-ui/react/combobox';
import {CheckIcon, ChevronDownIcon, SearchIcon} from 'lucide-react';
import {type ReactNode, useMemo} from 'react';

import {
  menuCheckClass,
  menuMetaClass,
  menuSearchClass,
  menuSearchInputClass,
} from '@/components/ui/menu-styles';
import {
  selectGroupClass,
  selectIconClass,
  selectItemClass,
  selectLabelClass,
  selectListClass,
  selectPopupClass,
  selectTriggerClass,
} from '@/components/ui/select';
import {cn} from '@/lib/utils';

export interface SearchSelectOption {
  value: string;
  label: string;
  /** Stays in the list whatever the search, e.g. a fallback like "Custom endpoint". */
  alwaysShown?: boolean;
  /** Shown before the label, e.g. a branch icon. */
  icon?: ReactNode;
  /** Muted text after the label, e.g. "default" or an age. */
  meta?: string;
}

export interface SearchSelectGroup {
  /** Omit for options that lead the list without a heading. */
  label?: string;
  options: SearchSelectOption[];
}

/** A select with a search box at the top of its list, for long lists like providers. */
export function SearchSelect({
  id,
  value,
  onValueChange,
  groups,
  placeholder = 'Select…',
  searchPlaceholder = 'Search…',
  emptyText = 'No matches.',
  className,
  look = 'select',
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  groups: SearchSelectGroup[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
  /** 'command' gives the popup the branch picker's fixed width instead of the trigger's. */
  look?: 'select' | 'command';
}) {
  const command = look === 'command';
  const items = useMemo(
    () =>
      groups.map((g, i) => ({
        value: g.label ?? `group-${i}`,
        label: g.label,
        items: g.options,
      })),
    [groups],
  );

  const selected = useMemo(
    () => groups.flatMap(g => g.options).find(o => o.value === value) ?? null,
    [groups, value],
  );

  return (
    <Combobox.Root
      items={items}
      value={selected}
      onValueChange={(option: SearchSelectOption | null) =>
        option && onValueChange(option.value)
      }
      isItemEqualToValue={(
        item: SearchSelectOption,
        current: SearchSelectOption,
      ) => item.value === current.value}
      filter={(option: SearchSelectOption, query) =>
        option.alwaysShown ||
        option.label.toLowerCase().includes(query.trim().toLowerCase())
      }
      autoHighlight
    >
      <Combobox.Trigger
        id={id}
        className={cn(
          'group/select-trigger h-8',
          selectTriggerClass,
          className,
        )}
      >
        <span className="flex-1 truncate text-left">
          <Combobox.Value placeholder={placeholder} />
        </span>
        <ChevronDownIcon className={selectIconClass} />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          align="start"
          sideOffset={4}
          className="isolate z-50"
        >
          <Combobox.Popup
            className={cn(
              selectPopupClass,
              'min-w-60 max-w-[calc(100vw-2rem)]',
              command && 'w-85',
            )}
            aria-label={placeholder}
          >
            <div className={menuSearchClass}>
              <SearchIcon />
              <Combobox.Input
                placeholder={searchPlaceholder}
                spellCheck={false}
                className={menuSearchInputClass}
              />
            </div>
            <Combobox.Empty className="px-3 py-6 text-center type-small text-muted-soft empty:hidden">
              {emptyText}
            </Combobox.Empty>
            <Combobox.List className={cn(selectListClass, 'empty:hidden')}>
              {(group: (typeof items)[number]) => (
                <Combobox.Group
                  key={group.value}
                  items={group.items}
                  className={selectGroupClass}
                >
                  {group.label && (
                    <Combobox.GroupLabel className={selectLabelClass}>
                      {group.label}
                    </Combobox.GroupLabel>
                  )}
                  <Combobox.Collection>
                    {(option: SearchSelectOption) => (
                      <Combobox.Item
                        key={option.value}
                        value={option}
                        className={selectItemClass}
                      >
                        {option.icon}
                        <span className="min-w-0 flex-1 truncate">
                          {option.label}
                        </span>
                        {option.meta && (
                          <span className={menuMetaClass}>{option.meta}</span>
                        )}
                        <Combobox.ItemIndicator className={menuCheckClass}>
                          <CheckIcon />
                        </Combobox.ItemIndicator>
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
