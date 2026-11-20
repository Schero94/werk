import {createContext} from 'react';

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
