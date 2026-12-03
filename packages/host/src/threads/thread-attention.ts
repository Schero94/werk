import type {WorkspaceStore} from '../stores/workspace-store';

/**
 * Whether the user has seen what a thread did: a thread turns unread when something happens in it while the user
 * isn't looking, and is seen again once it's open in the focused window with no page over it.
 */
export class ThreadAttention {
  constructor(
    private readonly store: Pick<
      WorkspaceStore,
      'activeThreadId' | 'thread' | 'updateThread'
    >,
    /** Whether a window is focused, as the app last told the host. */
    private readonly focused: () => boolean,
    /** Whether a page (settings, usage, the Bots list) covers the open thread, as the app last told the host. */
    private readonly covered: () => boolean = () => false,
  ) {}

  /** Whether the thread is open and in sight in the focused window, so the user sees its turn finish. */
  isWatching(threadId: string): boolean {
    return (
      this.store.activeThreadId === threadId &&
      this.focused() &&
      !this.covered()
    );
  }

  /**
   * Marks the thread unread unless the user is looking at it right now; the renderer chimes when a thread turns
   * unread. `failed` says whether the turn ended in an error, so the thread says so instead of reading as finished. Returns
   * whether it was marked, so the caller knows to push the workspace.
   */
  markUnread(threadId: string, failed?: boolean): boolean {
    if (this.isWatching(threadId)) return false;
    this.store.updateThread(threadId, {
      unread: true,
      // Left as it is when not given: news between turns (a command failing) doesn't change how the turn ended.
      ...(failed !== undefined && {failed: failed || undefined}),
    });

    return true;
  }

  /**
   * The user is now seeing the thread: what happened is no longer news, and an interrupted or failed turn says so in
   * the transcript. Returns whether anything changed.
   */
  seen(threadId: string | null): boolean {
    const meta = threadId ? this.store.thread(threadId) : undefined;
    if (!threadId || !(meta?.unread || meta?.interrupted || meta?.failed))
      return false;
    this.store.updateThread(threadId, {
      unread: false,
      interrupted: false,
      failed: undefined,
    });

    return true;
  }
}
