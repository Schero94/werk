import {cn} from 'cn';
import {CircleAlertIcon, CircleCheckIcon} from 'lucide-react';
import {createContext, useContext, useId, useState} from 'react';

import {pillClass} from '@/features/artifacts/parts';
import {ipcErrorMessage} from '@/lib/ipc-error';

/** How a rejected API key can be fixed from the transcript; absent where it can't, e.g. in a subagent's transcript. */
export interface KeyFix {
  /** The provider of the thread's model, e.g. "Anthropic". */
  provider: string;
  /** Tests the key, then saves it for the thread's model. Never sends a chat message. */
  save: (apiKey: string) => Promise<void>;
  openSettings: () => void;
  /** Opens the settings where cloud sandbox keys live, for turns the sandbox failed rather than the model. */
  openCloudSettings: () => void;
}

export const KeyFixContext = createContext<KeyFix | undefined>(undefined);

const linkClass =
  'cursor-pointer rounded-sm type-caption text-muted-ink underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring';

/** Uses the artifact card's frame, type scale and inset surface for a fixable API key error. */
export function KeyErrorCard({
  text,
  offer,
  resolved,
  resends = true,
}: {
  text: string;
  offer: boolean;
  resolved?: boolean;
  /** Whether saving a key sends the failed message again; not when no message was sent, e.g. the thread can't start. */
  resends?: boolean;
}) {
  const fix = useContext(KeyFixContext);
  const id = useId();
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(false);
  // `saved` is this card's own fix, before the reply arrives; `resolved` comes from the transcript and survives reloads.
  const [saved, setVerified] = useState(false);
  const verified = saved || !!resolved;
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const canFix = offer && fix;
  const provider = fix?.provider ?? 'The provider';
  // No key at all reads differently from one the provider turned down.
  const missing = /no api key/i.test(text);

  const submit = async () => {
    if (!fix || !key.trim() || checking || verified) return;
    setChecking(true);

    try {
      await fix.save(key.trim());
      setKey('');
      setError(null);
      setVerified(true);
    } catch (e) {
      setError(ipcErrorMessage(e));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role={verified ? 'status' : 'alert'}
      aria-busy={checking}
      className="max-w-[480px] overflow-hidden rounded-[16px] border border-hairline bg-surface-card"
    >
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-2">
        {verified ? (
          <CircleCheckIcon size={14} className="shrink-0 text-muted-ink" />
        ) : (
          <CircleAlertIcon size={14} className="shrink-0 text-muted-ink" />
        )}
        <span className="min-w-0 type-small font-medium text-ink">
          {verified
            ? 'API key verified'
            : missing
              ? 'API key missing'
              : 'API key rejected'}
        </span>
        <span
          className={cn(
            'ml-auto inline-flex h-5 shrink-0 items-center rounded-full px-2 type-caption',
            verified
              ? 'bg-[#a7e3b9] text-[#14532d]'
              : 'bg-[#f9a8b4] text-[#7f1d2d]',
          )}
        >
          {verified ? 'Connected' : 'Error'}
        </span>
      </div>
      <div className="mx-2 mb-2 flex flex-col gap-3 rounded-[12px] border border-hairline-soft bg-surface px-3 py-2.5">
        {/* The line above the field keeps its text while a key is checked, so the field and button don't move. */}
        <p
          id={`${id}-error`}
          className={cn(
            'type-small text-pretty',
            // Room for a two-line failure reason, so it doesn't push the field down when it appears.
            canFix && !verified && 'min-h-[2lh]',
            error && !verified ? 'text-error-ink' : 'text-muted-ink',
          )}
        >
          {verified
            ? saved
              ? `${provider} accepted this API key.${resends ? ' Sending your message again.' : ''}`
              : `${provider} accepted the new API key.`
            : (error ??
              (missing
                ? `${fix ? `${provider} needs` : 'This model needs'} an API key.${canFix ? ' Paste one to test the connection.' : ''}`
                : `${provider} didn't accept this API key.${canFix ? ' Paste a new one to test the connection.' : ''}`))}
        </p>
        {canFix && !verified && (
          <form
            className="flex flex-col"
            onSubmit={e => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="flex items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label={`${provider} API key`}
                placeholder={
                  missing ? 'Paste an API key' : 'Paste a new API key'
                }
                value={key}
                disabled={checking}
                onChange={e => setKey(e.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                className={cn(
                  'h-7 min-w-0 flex-1 rounded-[8px] border border-hairline-soft bg-surface-soft px-2.5 type-small text-ink outline-none placeholder:text-muted-soft focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50',
                  key && 'font-mono',
                )}
              />
              <button
                type="submit"
                disabled={!key.trim() || checking}
                className={cn(
                  pillClass,
                  'h-7 px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-default disabled:opacity-40',
                )}
              >
                {/* Both labels share one cell, so the button keeps the wider one's width. */}
                <span className="grid">
                  <span
                    className={cn(
                      'col-start-1 row-start-1',
                      checking && 'invisible',
                    )}
                  >
                    Retry
                  </span>
                  <span
                    className={cn(
                      'col-start-1 row-start-1',
                      !checking && 'invisible',
                    )}
                    aria-hidden={!checking}
                  >
                    Retrying…
                  </span>
                </span>
              </button>
            </div>
          </form>
        )}
        <pre
          id={`${id}-details`}
          hidden={!details}
          className="font-mono type-caption break-words whitespace-pre-wrap text-muted-ink"
        >
          {text}
        </pre>
        <div className="flex items-center gap-3">
          {canFix && (
            <button
              type="button"
              onClick={fix.openSettings}
              className={linkClass}
            >
              Settings
            </button>
          )}
          <button
            type="button"
            aria-expanded={details}
            aria-controls={`${id}-details`}
            onClick={() => setDetails(d => !d)}
            className={linkClass}
          >
            {details ? 'Hide details' : 'Show details'}
          </button>
        </div>
      </div>
    </div>
  );
}
