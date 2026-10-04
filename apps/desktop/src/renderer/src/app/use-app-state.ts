import type { MessageIntent } from "@rokura/protocol";
import type { AppSettings, QueuedMessage, SessionInfo, Workspace } from "@shared/types";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { type PendingAttachment, toAttachmentInputs } from "@/features/composer";
import { type Answer, emptyTranscript, reduce } from "@/features/transcript";
import { playChime } from "@/lib/chime";
import { ipcErrorMessage } from "@/lib/ipc-error";

interface Callbacks {
  /** First settings load, e.g. to open settings when no model can run yet. */
  onSettingsLoaded(settings: AppSettings): void;
  /** A session is shown; `navigated` when it's a different project or thread than before. */
  onSessionShown(info: SessionInfo, navigated: boolean): void;
}

/** Loads settings, workspace and the open session, and keeps them in sync with pushes from main. */
export function useAppState(callbacks: Callbacks) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [transcript, dispatch] = useReducer(reduce, emptyTranscript);
  const [queued, setQueued] = useState<QueuedMessage[]>([]);
  const latest = useRef(callbacks);
  latest.current = callbacks;
  // Background threads keep streaming events; only the open thread's belong in the transcript.
  const openThread = useRef<string | null>(null);
  const openProject = useRef<string | null>(null);
  const seenSession = useRef(false);
  const lastWorkspace = useRef<Workspace | null>(null);

  useEffect(() => {
    const showSession = (info: SessionInfo, navigated: boolean) => {
      // The first session is the one we launched into, even if a push beats getSession.
      const first = !seenSession.current;
      seenSession.current = true;
      openThread.current = info.threadId;
      openProject.current = info.projectId;
      setSession(info);
      setQueued(info.queued);
      dispatch({ type: "load", events: info.events });
      latest.current.onSessionShown(info, !first && navigated);
    };
    void window.rokura.getSettings().then((s) => {
      setSettings(s);
      latest.current.onSettingsLoaded(s);
    });
    void window.rokura.getWorkspace().then((w) => {
      lastWorkspace.current ??= w;
      setWorkspace(lastWorkspace.current);
    });
    void window.rokura.getSession().then((info) => showSession(info, false));
    const offEvent = window.rokura.onEvent((event) => {
      if (event.sessionId === openThread.current) dispatch({ type: "event", event });
    });
    const offSession = window.rokura.onSessionChanged((info) =>
      showSession(info, info.threadId !== openThread.current || info.projectId !== openProject.current),
    );
    const offQueue = window.rokura.onQueueChanged(({ threadId, queued }) => {
      if (threadId === openThread.current) setQueued(queued);
    });
    const offWorkspace = window.rokura.onWorkspaceChanged((next) => {
      // Main marks a finished turn unread only when the user wasn't watching it; that's when to chime.
      const before = new Map(lastWorkspace.current?.threads.map((t) => [t.id, t]));
      const finished = next.threads.some((t) => {
        const prev = before.get(t.id);
        return t.unread && t.status === "idle" && prev && !prev.unread && prev.status !== "idle";
      });
      if (finished) playChime();
      lastWorkspace.current = next;
      setWorkspace(next);
    });
    const offSettings = window.rokura.onSettingsChanged(setSettings);
    return () => {
      offEvent();
      offSession();
      offQueue();
      offWorkspace();
      offSettings();
    };
  }, []);

  const send = useCallback(async (text: string, attachments: PendingAttachment[], intent?: MessageIntent) => {
    try {
      await window.rokura.sendMessage({
        text,
        attachments: await toAttachmentInputs(attachments),
        ...(intent ? { intent } : {}),
      });
    } catch (err) {
      dispatch({ type: "error", text: ipcErrorMessage(err) });
    }
  }, []);

  /** Queues a message for when the running turn finishes. */
  const queue = useCallback(async (text: string, attachments: PendingAttachment[]) => {
    try {
      await window.rokura.queueMessage({ text, attachments: await toAttachmentInputs(attachments) });
    } catch (err) {
      dispatch({ type: "error", text: ipcErrorMessage(err) });
    }
  }, []);

  /** Sends a queued message now, steers the running turn with it, or drops it. */
  const actOnQueued = useCallback(async (id: string, action: "send" | "steer" | "remove") => {
    const threadId = openThread.current;
    if (!threadId) return;
    try {
      await window.rokura.queuedMessage(threadId, id, action);
    } catch (err) {
      dispatch({ type: "error", text: ipcErrorMessage(err) });
    }
  }, []);

  const answer = useCallback<Answer>(async (requestId, approved, note, revised) => {
    await window.rokura.send({
      type: "approval.respond",
      requestId,
      decision: approved ? "approve" : "reject",
      note,
      revised,
    });
  }, []);

  const stop = useCallback(() => void window.rokura.send({ type: "session.cancel" }), []);

  /** Branches the open thread after its first `turns` turns; main opens the new thread. */
  const fork = useCallback(async (turns: number) => {
    const threadId = openThread.current;
    if (!threadId) return;
    try {
      await window.rokura.forkThread(threadId, turns);
    } catch (err) {
      dispatch({ type: "error", text: ipcErrorMessage(err) });
    }
  }, []);

  return {
    settings,
    setSettings,
    workspace,
    session,
    transcript,
    queued,
    send,
    queue,
    actOnQueued,
    answer,
    stop,
    fork,
  };
}
