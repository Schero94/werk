import {cn} from 'cn';
import {createContext, useContext, useId, useState} from 'react';

import {TAB_ACTION, TAB_ACTION_PRIMARY} from '@/components/composer-tab';
import {ipcErrorMessage} from '@/lib/ipc-error';

import {TranscriptNotice} from './transcript-notice';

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

/** A rejected or missing API key, as a transcript notice with a field to paste a new one. */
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
    <TranscriptNotice
      status={verified ? 'done' : 'error'}
      title={
        verified
          ? 'API key verified'
          : missing
            ? 'API key missing'
            : 'API key rejected'
      }
      pill={verified ? 'Connected' : undefined}
    >
      <div className="flex flex-col gap-3" aria-busy={checking}>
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
                  TAB_ACTION,
                  TAB_ACTION_PRIMARY,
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
    </TranscriptNotice>
  );
}
