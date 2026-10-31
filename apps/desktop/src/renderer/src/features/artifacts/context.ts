import { createContext, useContext } from "react";
import type { ArtefactAt, Artefacts } from "./model";

/** How an artefact's error gets to the assistant: sent now, or queued behind the running turn. */
export interface ArtefactFix {
  /** A turn is running, so a fix queues instead of sending. */
  busy: boolean;
  /** Sends `text`, or queues it, replacing a fix for the same artefact (`key`) already waiting. */
  send: (text: string, key: string) => void;
  /** A fix for `key` is waiting in the queue. */
  queued: (key: string) => boolean;
  /** Takes the fix for `key` back out of the queue. */
  unqueue: (key: string) => void;
}

export interface ArtefactsContextValue {
  /** The thread whose saved artefacts load; null hides the cards. */
  threadId: string | null;
  artefacts: Artefacts;
  /** Puts text in the composer, for the user to send; absent hides the Choose buttons. */
  onDraft?: (text: string) => void;
  /** Sends or queues a fix for a page that throws; absent hides the Fix it button. */
  fix?: ArtefactFix;
  /** Opens an artefact in its tab and brings the tab to the front. */
  open: (at: ArtefactAt) => void;
}

export const ArtefactsContext = createContext<ArtefactsContextValue>({
  threadId: null,
  artefacts: { byGroup: new Map(), groupOf: new Map() },
  open: () => {},
});

export const useArtefacts = () => useContext(ArtefactsContext);
