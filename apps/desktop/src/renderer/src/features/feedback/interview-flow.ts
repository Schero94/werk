import type {TelemetryEventMap, TelemetryEventName} from '@n8n-werk/telemetry';

type InterviewEvent = Extract<TelemetryEventName, `user_interview_${string}`>;

type Track = <E extends InterviewEvent>(
  event: E,
  properties: TelemetryEventMap[E],
  flowId: string,
) => void;

/** Where the form was opened from: the one-time notice, or Send feedback. */
export type InterviewSource = 'prompt' | 'feedback';

/**
 * Tracks how far someone gets in signing up for a user interview. Each pass, from the notice or the opened form to its
 * end, has a random ID of its own, so its events make a funnel without saying whose install it was.
 */
export function createInterviewFlow(track: Track) {
  let promptId: string | null = null;
  let form: {
    id: string;
    source: InterviewSource;
    submitting: boolean;
    closed: boolean;
    failed: boolean;
  } | null = null;

  const abandon = () => {
    if (!form) return;
    track(
      'user_interview_form_abandoned',
      {source: form.source, submit_failed: form.failed},
      form.id,
    );

    form = null;
  };

  return {
    promptShown() {
      promptId = crypto.randomUUID();
      track('user_interview_prompt_shown', {}, promptId);
    },

    /** Does nothing once the notice was answered, so it's safe to call whenever the notice goes. */
    promptDismissed(how: 'no_thanks' | 'closed') {
      if (!promptId) return;
      track('user_interview_prompt_dismissed', {how}, promptId);
      promptId = null;
    },

    formOpened(source: InterviewSource) {
      if (form) {
        form.closed = false;

        return;
      }

      const id =
        source === 'prompt' && promptId ? promptId : crypto.randomUUID();

      if (source === 'prompt') promptId = null;
      form = {id, source, submitting: false, closed: false, failed: false};
      track('user_interview_form_opened', {source}, id);
    },

    submitting() {
      if (form) form.submitting = true;
    },

    submitFailed() {
      if (!form) return;
      form.submitting = false;
      form.failed = true;
      if (form.closed) abandon();
    },

    completed() {
      if (!form) return;
      track('user_interview_form_completed', {source: form.source}, form.id);
      form = null;
    },

    /** The form was closed or left. While a sign-up is being sent, its result decides how the pass ended. */
    formClosed() {
      if (form?.submitting) form.closed = true;
      else abandon();
    },
  };
}
