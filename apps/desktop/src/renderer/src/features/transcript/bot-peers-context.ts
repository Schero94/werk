import {createContext, type ReactNode} from 'react';

/** Another of the user's bots, as a bot's conversation shows it: who it is and where its conversation is. */
export interface BotPeer {
  id: string;
  name: string;
  threadId: string;
  /** Its icon, at about 18px. */
  avatar: ReactNode;
  /** Its icon at another size, e.g. beside a message it sent. */
  face: (size: number) => ReactNode;
  /** Its colour, as a CSS colour, for a rule beside what was asked of it. */
  color?: string;
  /** What it's doing, in a few words, while it works. */
  status?: string;
}

/** The user's bots, so a bot's conversation can show and open the others it talks to. */
export const BotPeersContext = createContext<readonly BotPeer[]>([]);
