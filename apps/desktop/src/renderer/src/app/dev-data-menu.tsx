import type {DevDataState} from '@shared/types';
import {
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';

type Appearance = 'light' | 'dark' | 'system';
const APPEARANCES: {id: Appearance; label: string}[] = [
  {id: 'light', label: 'Light'},
  {id: 'dark', label: 'Dark'},
  {id: 'system', label: 'Follow system'},
];

// Main starts every window in light, so that's where the menu starts; the choice lasts until the app restarts.
let appearance: Appearance = 'light';

import {useState} from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

function threads(n: number): string {
  return n === 1 ? '1 thread' : `${n} threads`;
}

/**
 * The DEV pill, which in the dev build switches the app's data folder: a fresh one (factory settings),
 * one saved earlier, or the folder shared with the stable app. Switching reloads the window.
 */
export function DevDataMenu() {
  const [state, setState] = useState<DevDataState | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<Appearance>(appearance);

  const pickAppearance = (next: Appearance) => {
    appearance = next;
    setMode(next);
    void window.rokura.devAppearance(next);
  };

  const use = async (id: string | null) => {
    setBusy(true);

    try {
      await window.rokura.devDataUse(id);
    } catch (e) {
      setBusy(false);
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <DropdownMenu
      onOpenChange={open => open && void window.rokura.devData().then(setState)}
    >
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={
              state?.path ??
              'Development build (pnpm desktop): click to switch databases'
            }
            // The same accent as the logo tile in the sidebar, so the two always match.
            className="mr-1.5 shrink-0 cursor-pointer rounded-full bg-accent-3 px-2 py-px text-[10px] leading-4 font-semibold tracking-wide text-white uppercase [-webkit-app-region:no-drag] disabled:opacity-60"
            disabled={busy}
          />
        }
      >
        {busy ? 'Switching…' : 'Dev'}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="max-w-80 min-w-64"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>Data in use</DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => state?.active !== null && void use(null)}
          >
            <span className={state?.active === null ? '' : 'invisible'}>
              <CheckIcon size={13} />
            </span>
            Shared with stable app
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {state && state.profiles.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Saved databases</DropdownMenuLabel>
              {state.profiles.map(p => (
                <DropdownMenuItem
                  key={p.id}
                  className="group"
                  onClick={() => p.id !== state.active && void use(p.id)}
                >
                  <span className={p.id === state.active ? '' : 'invisible'}>
                    <CheckIcon size={13} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <span className="text-muted-soft group-hover:hidden">
                    {threads(p.threads)}
                  </span>
                  {p.id !== state.active && (
                    <button
                      type="button"
                      title="Delete this database"
                      className="hidden cursor-pointer text-muted-soft group-hover:block hover:text-ink"
                      onClick={e => {
                        e.stopPropagation();

                        if (
                          confirm(
                            `Delete "${p.name}" (${threads(p.threads)})? This can't be undone.`,
                          )
                        ) {
                          void window.rokura.devDataDelete(p.id).then(setState);
                        }
                      }}
                    >
                      <Trash2Icon size={13} />
                    </button>
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Appearance</DropdownMenuLabel>
          {APPEARANCES.map(a => (
            <DropdownMenuItem
              key={a.id}
              closeOnClick={false}
              onClick={() => pickAppearance(a.id)}
            >
              <span className={mode === a.id ? '' : 'invisible'}>
                <CheckIcon size={13} />
              </span>
              {a.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void use('fresh')}>
          <SparklesIcon size={13} />
          Start fresh (factory settings)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void window.rokura.devDataReveal()}>
          <FolderOpenIcon size={13} />
          Reveal data folder
        </DropdownMenuItem>
        {state && (
          // A plain div: Base UI's group label throws outside a group.
          <div className="flex items-center gap-1.5 px-2 py-1 type-caption text-muted-ink">
            <DatabaseIcon size={11} className="shrink-0" />
            <span className="truncate" title={state.path}>
              {state.path}
            </span>
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
