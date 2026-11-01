import {Combobox} from '@base-ui/react/combobox';
import {CheckIcon, ChevronDownIcon, SearchIcon} from 'lucide-react';
import {useMemo} from 'react';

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
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  groups: SearchSelectGroup[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
}) {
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
          <Combobox.Popup className={selectPopupClass} aria-label={placeholder}>
            <div className="flex items-center gap-2 border-b border-hairline-soft px-2.5">
              <SearchIcon className="size-4 shrink-0 text-muted-ink" />
              <Combobox.Input
                placeholder={searchPlaceholder}
                spellCheck={false}
                className="h-9 w-full min-w-0 bg-transparent text-sm text-ink outline-none placeholder:text-muted-ink"
              />
            </div>
            <Combobox.Empty className="px-3 py-6 text-center text-muted-ink empty:hidden">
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
                        <span className="min-w-0 flex-1 truncate">
                          {option.label}
                        </span>
                        <Combobox.ItemIndicator className="pointer-events-none absolute right-2 flex size-4 items-center justify-center text-ink">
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
