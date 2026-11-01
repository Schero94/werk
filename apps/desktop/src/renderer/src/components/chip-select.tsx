import {ChevronDownIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface ChipOption {
  value: string;
  label: string;
}

/** Compact picker used in the composer and on settings rows. */
export function ChipSelect({
  icon,
  label,
  title,
  small,
  value,
  onValueChange,
  disabled,
  options,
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
  options?: ChipOption[];
  groups?: {label: string; options: ChipOption[]}[];
  'aria-label'?: string;
}) {
  const choose = (next: unknown) => {
    if (typeof next === 'string') onValueChange(next);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <Button
            variant="ghost"
            size={small ? 'xs' : 'sm'}
            className={
              small ? 'max-w-48' : 'max-w-48 px-1.5 text-[0.75rem] font-normal'
            }
            title={title}
            aria-label={ariaLabel}
          />
        }
      >
        {icon}
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDownIcon className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-72 min-w-44">
        {groups?.map(group => (
          <DropdownMenuGroup key={group.label}>
            <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={value} onValueChange={choose}>
              {group.options.map(option => (
                <DropdownMenuRadioItem key={option.value} value={option.value}>
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        ))}
        {groups && options && options.length > 0 ? (
          <DropdownMenuSeparator />
        ) : null}
        {options && options.length > 0 ? (
          <DropdownMenuRadioGroup value={value} onValueChange={choose}>
            {options.map(option => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
