import type {BotAppEvent} from '@n8n-loop/protocol/host-api/triggers';
import {useId} from 'react';

import {SettingsSelect} from '@/components/settings-select';
import {Textarea} from '@/components/ui/textarea';

import {type AppEventDraft, appEventDraft} from './trigger-draft';

function eventLabel({name, event}: BotAppEvent | AppEventDraft) {
  return `${name} · ${event}`;
}

function eventId({name, event, account}: BotAppEvent | AppEventDraft) {
  return JSON.stringify([name, event, account]);
}

export function AppEventPicker({
  events,
  when,
  onChange,
}: {
  events: BotAppEvent[];
  when?: AppEventDraft;
  onChange: (next: AppEventDraft) => void;
}): React.JSX.Element {
  return (
    <SettingsSelect
      small
      align="start"
      aria-label={when ? 'App event' : 'Add app trigger'}
      heading="App events"
      title={when && eventLabel(when)}
      label={when ? eventLabel(when) : 'Add app trigger'}
      value={when ? eventId(when) : ''}
      disabled={!events.length}
      onValueChange={id => {
        const next = events.find(e => eventId(e) === id);
        if (next && (!when || eventId(when) !== id))
          onChange(appEventDraft(next));
      }}
      options={events.map(e => ({
        value: eventId(e),
        label: eventLabel(e),
        description: `Account ${e.account.slice(0, 12)}`,
        hint: `${eventLabel(e)} · Account ${e.account}`,
      }))}
    />
  );
}

export function AppEventFields({
  when,
  events,
  discovered,
  onChange,
}: {
  when: AppEventDraft;
  events: BotAppEvent[];
  discovered: boolean;
  onChange: (next: AppEventDraft) => void;
}): React.JSX.Element {
  const argsId = useId();
  const recoveryId = useId();
  const event = events.find(e => eventId(e) === eventId(when));

  return (
    <div className="flex min-w-0 flex-col gap-2 type-caption text-muted-ink">
      <div className="flex flex-wrap items-center gap-2">
        <AppEventPicker events={events} when={when} onChange={onChange} />
        <span title={when.account}>Account {when.account.slice(0, 12)}</span>
      </div>
      {event && (
        <>
          {event.description && (
            <p className="wrap-anywhere">{event.description}</p>
          )}
          <details>
            <summary className="cursor-pointer">Event input schema</summary>
            <pre className="mt-1 max-h-44 overflow-auto select-text">
              {JSON.stringify(event.inputSchema, null, 2)}
            </pre>
          </details>
        </>
      )}
      {!event && discovered && (
        <p className="wrap-anywhere">
          {eventLabel(when)} isn't listed for this account. Check app access or
          choose a different event.
        </p>
      )}
      <label htmlFor={argsId} className="flex flex-col gap-1">
        Event arguments (JSON)
        <Textarea
          id={argsId}
          spellCheck={false}
          value={when.argumentsText}
          onChange={e => onChange({...when, argumentsText: e.target.value})}
          className="max-h-48 min-h-10 font-mono text-ink"
        />
      </label>
      <details open={Boolean(when.recoveryText)}>
        <summary className="cursor-pointer">
          Recover missed events (optional)
        </summary>
        <p className="my-1">
          Use a read-only tool from this app to find missed rows by a stable
          event key. Leave blank to skip the snapshot.
        </p>
        <label htmlFor={recoveryId} className="flex flex-col gap-1">
          Recovery (JSON)
          <Textarea
            id={recoveryId}
            spellCheck={false}
            placeholder='{"key":"id","snapshot":{"tool":"list_items","arguments":{},"rows":"items"}}'
            value={when.recoveryText}
            onChange={e => onChange({...when, recoveryText: e.target.value})}
            className="max-h-48 font-mono text-ink"
          />
        </label>
      </details>
    </div>
  );
}
