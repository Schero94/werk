import {
  EMPTY_REVIEW,
  type ReviewAsk,
  type ReviewFinding,
  type ReviewFindings,
  type ReviewGuide,
  type ReviewQuestion,
  type ReviewState,
} from '@n8n-loop/protocol/host-api/review';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

import type {ReviewComment} from './review';
import type {LoadedDiff} from './use-file-diffs';

/** How long changes settle before they're saved, so ticking through files writes once. */
const SAVE_DELAY_MS = 500;

export interface ReviewApi {
  comments: ReviewComment[];
  setComments: (comments: ReviewComment[]) => void;
  viewed: Set<string>;
  setViewed: (viewed: Set<string>) => void;
  toggleViewed: (path: string) => void;
  guide: ReviewGuide | null;
  /** The diffs differ from the ones the guide was made from. */
  guideStale: boolean;
  generating: boolean;
  guideError: string | null;
  generateGuide: () => void;
  asks: ReviewAsk[];
  /** Ids of questions still being answered. */
  asking: Set<string>;
  ask: (q: ReviewQuestion & {anchor?: number}) => void;
  /** Asks a follow-up in a question's thread, with the thread so far. */
  reply: (id: string, text: string) => void;
  dismissAsk: (id: string) => void;
  /** The model's review of the changes: findings on lines, with what the reviewer decided on each. */
  findings: ReviewFindings | null;
  /** The diffs differ from the ones the review was made from. */
  findingsStale: boolean;
  reviewing: boolean;
  reviewError: string | null;
  runReview: () => void;
  /** Adds a finding to the review as a pending comment, dismisses it, or (null) takes that back. */
  decideFinding: (id: string, decision: 'added' | 'dismissed' | null) => void;
  /** Sends nothing: clears comments after they went to the agent. */
  clearComments: () => void;
}

/** A short fingerprint of the diffs, so a saved guide knows when the files moved on. */
export function diffFingerprint(diffs: Map<string, LoadedDiff>): string {
  let h = 5381;

  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  };

  for (const path of [...diffs.keys()].sort()) {
    const d = diffs.get(path)!;
    feed(path);
    if ('error' in d) continue;
    feed(`\0${d.original.length}\0${d.modified}`);
  }

  return `${diffs.size}-${(h >>> 0).toString(36)}`;
}

/**
 * A thread's review: viewed files, pending comments, its guide and questions, kept by the host with the thread so
 * a reload or a thread switch comes back to them.
 */
export function useReview(
  threadId: string | null,
  diffs: Map<string, LoadedDiff>,
  paths: string[],
): ReviewApi {
  const [state, setState] = useState<{
    threadId: string | null;
    review: ReviewState;
  }>({threadId: null, review: EMPTY_REVIEW});

  const [generating, setGenerating] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [asking, setAsking] = useState<Set<string>>(() => new Set());
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const review = state.threadId === threadId ? state.review : EMPTY_REVIEW;
  const latest = useRef(review);
  latest.current = review;
  const current = useRef(threadId);
  current.current = threadId;

  useEffect(() => {
    setGuideError(null);
    setGenerating(false);
    setReviewError(null);
    setReviewing(false);
    if (!threadId) return setState({threadId, review: EMPTY_REVIEW});
    let live = true;
    void host
      .getReview(threadId)
      .catch(() => EMPTY_REVIEW)
      .then(r => live && setState({threadId, review: r}));

    return () => {
      live = false;
    };
  }, [threadId]);

  // Saves after changes settle; a pending save still goes out when the thread changes.
  const pending = useRef<{threadId: string; timer: number} | null>(null);
  const flush = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    void host.saveReview(p.threadId, latest.current).catch(() => {});
  }, []);

  useEffect(() => flush, [threadId, flush]);

  const update = useCallback(
    (change: (r: ReviewState) => ReviewState) => {
      // A late answer for a thread no longer open goes straight to that thread's file.
      if (!threadId) return;

      if (current.current !== threadId) {
        void host
          .getReview(threadId)
          .then(r => host.saveReview(threadId, change(r)))
          .catch(() => {});

        return;
      }

      setState(prev =>
        prev.threadId === threadId
          ? {threadId, review: change(prev.review)}
          : prev,
      );

      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = {
        threadId,
        timer: window.setTimeout(flush, SAVE_DELAY_MS),
      };
    },
    [threadId, flush],
  );

  const viewed = useMemo(() => new Set(review.viewed), [review.viewed]);
  const fingerprint = useMemo(() => diffFingerprint(diffs), [diffs]);
  const loaded = paths.length > 0 && paths.every(p => diffs.has(p));

  const generateGuide = () => {
    if (!threadId || generating || paths.length === 0) return;
    setGenerating(true);
    setGuideError(null);
    host
      .generateReviewGuide(threadId, paths, fingerprint)
      .then(guide =>
        setState(prev =>
          prev.threadId === threadId
            ? {threadId, review: {...prev.review, guide}}
            : prev,
        ),
      )
      .catch((err: unknown) => setGuideError(ipcErrorMessage(err)))
      .finally(() => setGenerating(false));
  };

  const runReview = () => {
    if (!threadId || reviewing || paths.length === 0) return;
    setReviewing(true);
    setReviewError(null);
    host
      .reviewChanges(threadId, paths, fingerprint)
      .then(findings =>
        setState(prev =>
          prev.threadId === threadId
            ? {threadId, review: {...prev.review, findings}}
            : prev,
        ),
      )
      .catch((err: unknown) => setReviewError(ipcErrorMessage(err)))
      .finally(() => setReviewing(false));
  };

  const decideFinding: ReviewApi['decideFinding'] = (id, decision) =>
    update(r => {
      const f = r.findings?.findings.find(x => x.id === id);
      if (!r.findings || !f) return r;
      // Undoing or changing an added finding takes its pending comment back out.
      let comments = f.commentId
        ? r.comments.filter(c => c.id !== f.commentId)
        : r.comments;

      let next: ReviewFinding = {
        ...f,
        decision: decision ?? undefined,
        commentId: undefined,
      };

      if (decision === 'added') {
        const comment = findingComment(f, diffs.get(f.path));
        comments = [...comments, comment];
        next = {...next, commentId: comment.id};
      }

      return {
        ...r,
        comments,
        findings: {
          ...r.findings,
          findings: r.findings.findings.map(x => (x.id === id ? next : x)),
        },
      };
    });

  const send = (
    id: string,
    question: ReviewQuestion,
    apply: (
      a: ReviewAsk,
      result: {answer?: string; error?: string},
    ) => ReviewAsk,
  ) => {
    if (!threadId) return;
    setAsking(prev => new Set(prev).add(id));
    host
      .askReview(threadId, question)
      .then(
        answer => ({answer}),
        (err: unknown) => ({error: ipcErrorMessage(err)}),
      )
      .then(result => {
        setAsking(prev => {
          const next = new Set(prev);
          next.delete(id);

          return next;
        });

        update(r => ({
          ...r,
          asks: r.asks.map(a => (a.id === id ? apply(a, result) : a)),
        }));
      });
  };

  const ask: ReviewApi['ask'] = q => {
    if (!threadId) return;
    const id = crypto.randomUUID();
    update(r => ({...r, asks: [...r.asks, {id, ...q}]}));
    const {anchor: _, ...question} = q;
    send(id, question, (a, result) => ({...a, ...result}));
  };

  const reply: ReviewApi['reply'] = (id, text) => {
    const a = latest.current.asks.find(x => x.id === id);
    if (!a || asking.has(id)) return;
    const index = a.replies?.length ?? 0;
    // Only answered turns are context; a failed one adds nothing for the model.
    const earlier = [
      {question: a.question, answer: a.answer},
      ...(a.replies ?? []),
    ].flatMap(t =>
      t.answer ? [{question: t.question, answer: t.answer}] : [],
    );

    update(r => ({
      ...r,
      asks: r.asks.map(x =>
        x.id === id
          ? {...x, replies: [...(x.replies ?? []), {question: text}]}
          : x,
      ),
    }));

    send(
      id,
      {
        question: text,
        stepId: a.stepId,
        path: a.path,
        side: a.side,
        startLine: a.startLine,
        endLine: a.endLine,
        code: a.code,
        earlier,
      },
      (x, result) => ({
        ...x,
        replies: (x.replies ?? []).map((t, i) =>
          i === index ? {...t, ...result} : t,
        ),
      }),
    );
  };

  return {
    comments: review.comments,
    setComments: comments => update(r => ({...r, comments})),
    viewed,
    setViewed: next => update(r => ({...r, viewed: [...next]})),
    toggleViewed: path =>
      update(r => ({
        ...r,
        viewed: r.viewed.includes(path)
          ? r.viewed.filter(p => p !== path)
          : [...r.viewed, path],
      })),
    guide: review.guide,
    guideStale:
      review.guide !== null &&
      loaded &&
      review.guide.fingerprint !== fingerprint,
    generating,
    guideError,
    generateGuide,
    asks: review.asks,
    asking,
    ask,
    reply,
    dismissAsk: id =>
      update(r => ({...r, asks: r.asks.filter(a => a.id !== id)})),
    findings: review.findings,
    findingsStale:
      review.findings !== null &&
      loaded &&
      review.findings.fingerprint !== fingerprint,
    reviewing,
    reviewError,
    runReview,
    decideFinding,
    clearComments: () => update(r => ({...r, comments: []})),
  };
}

/** A finding as a pending comment on its lines, in words the agent can act on. */
export function findingComment(
  f: ReviewFinding,
  diff: LoadedDiff | undefined,
): ReviewComment {
  const code =
    diff && !('error' in diff)
      ? diff.modified
          .split('\n')
          .slice(f.startLine - 1, f.endLine)
          .join('\n')
      : '';

  const suggestion = f.suggestion
    ? `\n\nSuggested change:\n\`\`\`\n${f.suggestion}\n\`\`\``
    : '';

  return {
    id: crypto.randomUUID(),
    path: f.path,
    side: 'new',
    startLine: f.startLine,
    endLine: f.endLine,
    anchor: f.endLine,
    code,
    text: `${f.title}. ${f.comment}${suggestion}`,
  };
}
