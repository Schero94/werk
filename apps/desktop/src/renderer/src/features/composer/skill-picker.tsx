import type {SkillInfo} from '@n8n-loop/protocol';
import {SparklesIcon} from 'lucide-react';
import {useEffect, useRef} from 'react';

import {
  CommandFooter,
  CommandItem,
  CommandLabel,
  CommandMeta,
  CommandNote,
  commandPanelClass,
} from '@/components/ui/command';
import {Popover, PopoverContent} from '@/components/ui/popover';
import {paletteItemClass} from '@/features/command-palette/command-palette';

/** Names starting with the query first, then names containing it, then descriptions mentioning it. */
export function matchSkills(skills: SkillInfo[], query: string): SkillInfo[] {
  const q = query.trim().toLowerCase();

  const rank = (s: SkillInfo) => {
    const name = s.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    if (s.description.toLowerCase().includes(q)) return 2;

    return -1;
  };

  return skills
    .map(s => ({s, r: rank(s)}))
    .filter(x => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.s.name.localeCompare(b.s.name))
    .map(x => x.s);
}

/**
 * The skills list a `/` in the composer opens. The search is what's typed after the `/` in the composer itself, which
 * keeps focus and drives the keys (arrows to move, Enter or Tab to pick, Esc to keep typing); this only shows matches.
 */
export function SkillPicker({
  anchor,
  skills,
  matches,
  active,
  onActive,
  onPick,
  onDismiss,
}: {
  /** What it opens above: the composer box. */
  anchor: Element | null;
  skills: SkillInfo[];
  matches: SkillInfo[];
  active: number;
  onActive: (index: number) => void;
  onPick: (skill: SkillInfo) => void;
  onDismiss: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const selected = matches[active];

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-item="${active}"]`)
      ?.scrollIntoView({block: 'nearest'});
  }, [active]);

  return (
    <Popover
      open
      onOpenChange={next => {
        if (!next) onDismiss();
      }}
    >
      <PopoverContent
        anchor={anchor}
        side="top"
        align="start"
        sideOffset={6}
        // Focus stays in the composer, where the search is typed.
        initialFocus={false}
        finalFocus={false}
        className={commandPanelClass}
        // Clicking in the list mustn't take focus from the composer.
        onMouseDown={e => e.preventDefault()}
      >
        <div ref={listRef} className="p-1">
          {/* A fixed height whatever the query matches, so the popover doesn't jump as you type. */}
          <div className="h-44 overflow-y-auto">
            {matches.length === 0 ? (
              <CommandNote>
                {skills.length ? 'No matching skills' : 'No skills yet'}
              </CommandNote>
            ) : (
              <CommandLabel>Skills</CommandLabel>
            )}
            {matches.map((s, i) => (
              <CommandItem
                key={`${s.scope}:${s.name}`}
                data-item={i}
                active={i === active}
                onMouseMove={() => i !== active && onActive(i)}
                onClick={() => onPick(s)}
                title={s.file}
                // The same highlight as the ⌘K palette and quick open, which the faint menu tint is too quiet beside.
                className={paletteItemClass}
              >
                <SparklesIcon size={14} className="shrink-0 text-muted-ink" />
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                {s.scope === 'global' && <CommandMeta>global</CommandMeta>}
                {s.scope === 'app' && <CommandMeta>built in</CommandMeta>}
                {s.scope === 'learned' && <CommandMeta>learned</CommandMeta>}
              </CommandItem>
            ))}
          </div>
        </div>
        {selected && (
          // The clamp sits on an inner element: on the padded box itself, the 4th line shows half-cut in the padding.
          <div className="shrink-0 border-t border-hairline-soft px-3 py-2 type-caption text-muted-ink">
            <p className="line-clamp-3">{selected.description}</p>
          </div>
        )}
        <CommandFooter
          keys={[
            ['↵', 'Insert'],
            ['esc', 'Keep typing'],
          ]}
        />
      </PopoverContent>
    </Popover>
  );
}
