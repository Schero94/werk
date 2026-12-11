import {Columns2Icon, Rows2Icon} from 'lucide-react';
import type {ReactElement} from 'react';

import {cn} from '@/lib/utils';

import type {DiffLayout} from './use-diff-layout';

const OPTIONS: {value: DiffLayout; label: string; icon: typeof Rows2Icon}[] = [
  {value: 'inline', label: 'Inline diff', icon: Rows2Icon},
  {value: 'split', label: 'Side-by-side diff', icon: Columns2Icon},
];

/** Compact icon toggle between inline and side-by-side diff views. */
export function DiffLayoutToggle({
  layout,
  onChange,
  className,
}: {
  layout: DiffLayout;
  onChange: (next: DiffLayout) => void;
  className?: string;
}): ReactElement {
  return (
    <fieldset
      aria-label="Diff layout"
      className={cn(
        'inline-flex h-[30px] shrink-0 items-center gap-0.5 rounded-(--radius-control) border border-hairline-soft bg-[color-mix(in_oklab,var(--color-floor),var(--color-ink)_3%)] p-0.5',
        className,
      )}
    >
      {OPTIONS.map(({value, label, icon: Icon}) => {
        const active = layout === value;

        return (
          <button
            key={value}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={label}
            onClick={() => onChange(value)}
            className={cn(
              'inline-flex h-full w-6 cursor-pointer items-center justify-center rounded-[calc(var(--radius-control)-3px)] outline-none transition-[background-color,color,box-shadow] duration-(--duration-fast) ease-(--ease-out) focus-visible:outline-2 focus-visible:outline-focus-ring',
              active
                ? 'bg-selected text-ink shadow-(--shadow-card-edge)'
                : 'text-muted-soft hover:bg-floor-hover hover:text-ink',
            )}
          >
            <Icon size={14} />
          </button>
        );
      })}
    </fieldset>
  );
}
