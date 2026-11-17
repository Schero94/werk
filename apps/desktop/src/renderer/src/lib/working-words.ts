import {useSyncExternalStore} from 'react';

/** What the working row says while the agent runs: plain "Thinking…", or rotating n8n puns. */
export type WorkingWords = 'plain' | 'playful';

const STORAGE_KEY = 'rokura:working-words';
/** Set once the user acted on the one-time hint by the working row, so it doesn't come back. */
const HINT_KEY = 'rokura:working-words-hint-seen';
const DEFAULT_WORDS: WorkingWords = 'playful';
const listeners = new Set<() => void>();

export function isWorkingWords(value: unknown): value is WorkingWords {
  return value === 'plain' || value === 'playful';
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the choice for this session when storage is unavailable.
  }

  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  // Another window changing it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === HINT_KEY || !event.key)
      listener();
  };

  window.addEventListener('storage', onStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function getWords(): WorkingWords {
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
