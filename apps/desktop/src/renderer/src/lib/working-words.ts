import {useSyncExternalStore} from 'react';

/** The label next to the activity icon. */
export type WorkingWords = 'plain' | 'playful' | 'custom' | 'off';

const STORAGE_KEY = 'rokura:working-words';
/** Set once the user acted on the one-time hint by the working row, so it doesn't come back. */
const HINT_KEY = 'rokura:working-words-hint-seen';
const DEFAULT_WORDS: WorkingWords = 'playful';
const PHRASES_KEY = 'rokura:working-words-list';

/** What the built-in rotating mode says. */
export const BUILT_IN_PHRASES: readonly string[] = [
  'Pinning data…',
  'Herding nodes…',
  'Bribing the IF…',
  'Flipping Switches…',
  'Poking the Webhook…',
  'Nudging the Trigger…',
  'Looping items…',
  'Splitting Out…',
  'Mowing Fields…',
  'Whispering $json…',
  'Code node cooking…',
  'Knocking on APIs…',
  'Wait-ing…',
  'Calling backup…',
  'Jiggling creds…',
  'Sticky-noting…',
  'Hyping the Agent…',
  'Webhook-ing back…',
  'Dodging errors…',
  'Tickling the Cron…',
];

/** The phrases the custom mode starts with, until the user edits the list. */
export const DEFAULT_PHRASES: readonly string[] = [
  'Pinning data…',
  'Herding nodes…',
  'Bribing the IF…',
  'Flipping Switches…',
  'Poking the Webhook…',
];
const fallback = new Map<string, string>();
const listeners = new Set<() => void>();

export function isWorkingWords(value: unknown): value is WorkingWords {
  return (
    value === 'plain' ||
    value === 'playful' ||
    value === 'custom' ||
    value === 'off'
  );
}

function read(key: string): string | null {
  try {
    return fallback.get(key) ?? localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
    fallback.delete(key);
  } catch {
    fallback.set(key, value);
  }

  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  // Another window changing it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null) fallback.clear();
    else if (
      event.key === STORAGE_KEY ||
      event.key === HINT_KEY ||
      event.key === PHRASES_KEY
    )
      fallback.delete(event.key);
    else return;
    listener();
  };

  window.addEventListener('storage', onStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function getWords(): WorkingWords {
  const value = read(STORAGE_KEY);

  return isWorkingWords(value) ? value : DEFAULT_WORDS;
}

export function setWorkingWords(value: WorkingWords): void {
  write(STORAGE_KEY, value);
}

export function useWorkingWords(): WorkingWords {
  return useSyncExternalStore(subscribe, getWords);
}

const getHintSeen = () => read(HINT_KEY) === '1';

export function useWorkingWordsHintSeen(): boolean {
  return useSyncExternalStore(subscribe, getHintSeen);
}

export function markWorkingWordsHintSeen(): void {
  write(HINT_KEY, '1');
}

let phrasesRaw: string | null | undefined;
let phrasesCache: readonly string[] = DEFAULT_PHRASES;

function cleanPhrases(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return value
    .filter((v): v is string => typeof v === 'string')
    .map(v => v.trim())
    .filter(Boolean);
}

/** The user's phrases, or the defaults when none are saved. The result is stable until the list changes. */
export function getPhrases(): readonly string[] {
  const raw = read(PHRASES_KEY);

  if (raw === phrasesRaw) return phrasesCache;
  phrasesRaw = raw;
  phrasesCache = DEFAULT_PHRASES;

  if (raw !== null) {
    try {
      const list = cleanPhrases(JSON.parse(raw));

      if (list.length > 0) phrasesCache = list;
    } catch {
      // Keep the defaults for an unreadable list.
    }
  }

  return phrasesCache;
}

/** Save the phrases; an empty list brings the defaults back. */
export function setPhrases(phrases: readonly string[]): void {
  const list = cleanPhrases(phrases);

  if (list.length === 0) resetPhrases();
  else write(PHRASES_KEY, JSON.stringify(list));
}

export function resetPhrases(): void {
  try {
    localStorage.removeItem(PHRASES_KEY);
  } catch {
    // Storage blocked.
  }

  fallback.delete(PHRASES_KEY);
  for (const listener of listeners) listener();
}

export function useWorkingPhrases(): readonly string[] {
  return useSyncExternalStore(subscribe, getPhrases);
}
