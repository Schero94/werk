import type {McpCatalogEntry} from '@rokura/protocol';
import {SearchIcon} from 'lucide-react';
import {useState} from 'react';

import {SpinnerIcon} from '@/components/icons';
import {ItemDetail, ItemName, ItemText} from '@/components/item-row';
import {Badge} from '@/components/ui/badge';
import {Input} from '@/components/ui/input';

import {ServerTile} from './server-row';
import {useMcpCatalog} from './use-mcp-catalog';

/** A searchable list of known servers; Rokura's checked ones first, then the public MCP registry's. */
export function CatalogPicker({
  onPick,
  onCustom,
  disabled,
}: {
  onPick: (entry: McpCatalogEntry) => void;
  /** Leaves the list to set a server up by hand. */
  onCustom: () => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState('');
  const catalog = useMcpCatalog({query: query.trim()});
  const entries = catalog?.entries ?? [];
  const curated = entries.filter(e => e.source === 'curated');
  const registry = entries.filter(e => e.source === 'registry');

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="relative">
        <SearchIcon
          size={14}
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-ink"
        />
        <Input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search GitHub, Linear, Notion…"
          aria-label="Search servers"
          className="pl-8"
          spellCheck={false}
          autoFocus
        />
      </div>
      <div className="-mx-2 flex max-h-96 min-w-0 flex-col overflow-x-hidden overflow-y-auto">
        {curated.map(e => (
          <CatalogItem
            key={e.id}
            entry={e}
            onPick={onPick}
            disabled={disabled}
          />
        ))}
        {registry.length > 0 && (
          <p className="mt-3 border-t border-hairline-soft px-2 pt-4 pb-2 type-caption text-muted-ink">
            From the public MCP registry. Roku hasn't checked these; review them
            before adding.
          </p>
        )}
        {registry.map(e => (
          <CatalogItem
            key={e.id}
            entry={e}
            onPick={onPick}
            disabled={disabled}
          />
        ))}
        {catalog?.registry === 'searching' && (
          <p className="flex items-center gap-1.5 px-2 py-2 type-caption text-muted-ink">
            <SpinnerIcon size={12} />
            Searching the MCP registry…
          </p>
        )}
        {catalog &&
          entries.length === 0 &&
          catalog.registry !== 'searching' && (
            <p className="px-2 py-3 type-small text-muted-ink">
              No known server matches “{query.trim()}”.
              {catalog.registry === 'unavailable' &&
                " The MCP registry couldn't be reached."}
            </p>
          )}
      </div>
      <button
        type="button"
        className="self-start type-caption text-muted-ink transition-colors hover:text-ink"
        onClick={onCustom}
      >
        Not listed? <span className="text-ink">Set up a server yourself →</span>
      </button>
    </div>
  );
}

function CatalogItem({
  entry: e,
  onPick,
  disabled,
}: {
  entry: McpCatalogEntry;
  onPick: (entry: McpCatalogEntry) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="flex min-w-0 items-center gap-3 rounded-(--radius-control) px-2 py-2 text-left transition-[background-color] duration-(--duration-fast) hover:bg-surface-card focus-visible:bg-surface-card focus-visible:outline-none disabled:opacity-60"
      onClick={() => onPick(e)}
      disabled={disabled}
    >
      <ServerTile server={e} />
      <ItemText className="min-w-0 flex-1">
        <ItemName>{e.name}</ItemName>
        <ItemDetail title={e.description}>
          {e.description || e.config.url || e.config.command}
        </ItemDetail>
      </ItemText>
      <span className="flex shrink-0 gap-1.5">
        {e.auth === 'oauth' && <Badge variant="secondary">Sign in</Badge>}
        {e.auth === 'secret' && <Badge variant="secondary">Needs a key</Badge>}
        {e.config.command && <Badge variant="outline">Runs locally</Badge>}
      </span>
    </button>
  );
}
