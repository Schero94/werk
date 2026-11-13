import type {McpCatalogSecret} from '@n8n-loop/protocol';

import {KeyIcon} from '@/components/icons';
import {Input} from '@/components/ui/input';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

/** A secret to ask for: its `${NAME}`, and what it is and where to get it when the catalog knows. */
export type SecretAsk = Pick<McpCatalogSecret, 'name'> &
  Partial<McpCatalogSecret>;

/** Password fields for the secrets a server needs; the values go straight to the host's encrypted store. */
export function SecretFields({
  asks,
  values,
  onChange,
  disabled,
  saved = [],
}: {
  asks: SecretAsk[];
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  disabled?: boolean;
  /** Secrets already stored: their fields replace the value, and may stay empty to keep it. */
  saved?: string[];
}) {
  if (asks.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5">
      {asks.map(s => (
        <div key={s.name} className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <KeyIcon size={13} className="mt-0.75 shrink-0 text-muted-ink" />
            <span className="flex min-w-0 flex-col gap-px">
              <label
                htmlFor={`secret-${s.name}`}
                className={cn(
                  'truncate type-small text-ink',
                  !s.label && 'font-mono',
                )}
              >
                {s.label ?? s.name}
              </label>
              {(s.label || s.help) && (
                <span className="flex min-w-0 items-center gap-1.5 type-caption text-muted-ink [--text-caption-size:11px]">
                  {s.label && (
                    <span className="truncate font-mono">{s.name}</span>
                  )}
                  {s.label && s.help && <span aria-hidden>·</span>}
                  {s.help && (
                    <a
                      href={s.help}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 underline decoration-dotted underline-offset-2 hover:text-ink"
                    >
                      Where do I get this?
                    </a>
                  )}
                </span>
              )}
            </span>
          </div>
          <Input
            id={`secret-${s.name}`}
            type="password"
            className="w-64"
            value={values[s.name] ?? ''}
            onChange={e => onChange({...values, [s.name]: e.target.value})}
            placeholder={
              saved.includes(s.name) ? 'Paste a new value' : 'Paste the value'
            }
            autoComplete="off"
            disabled={disabled}
          />
        </div>
      ))}
      <p className="type-caption text-muted-ink">
        {asks.length === 1 ? 'It stays' : 'They stay'} on this computer,
        encrypted; the agent never sees {asks.length === 1 ? 'it' : 'them'}.
      </p>
    </div>
  );
}

/** Saves the typed secrets on the host, before the config that refers to them. */
export async function saveSecrets(
  asks: SecretAsk[],
  values: Record<string, string>,
): Promise<void> {
  for (const {name} of asks) {
    await host.mcp({
      type: 'mcp.setSecret',
      name,
      value: values[name]!.trim(),
    });
  }
}
