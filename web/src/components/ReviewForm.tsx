import { useEffect, useRef, useState } from 'react';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { Kbd } from './ui/Kbd';
import {
  REASON_REQUIRED,
  buildReview,
  emptyDrafts,
  hasReason,
  postReview,
  reviewFailure,
  runningScores,
  scoreProblem,
  type Decision,
  type ScoreDraft,
} from '../lib/review';
import { isTypingTarget, useShortcuts } from '../lib/shortcuts';
import { reviewScoreLabel, type Criterion, type Submission } from '../lib/submission';

// P20 (SCRUM-26): the supervisor scores every criterion, writes a reason, and approves or
// requests changes. It sits on the latest version of /s/:id while that version is waiting.
// SCRUM-25: a approves and r requests changes, from anywhere on the page but a text field.
// Esc leaves a field so the keys work again. Each key is printed on its button.
// SCRUM-27: "Request changes" stays off until a reason is written; approving needs none.

const FIELD =
  'w-full rounded-md border bg-surface px-3 text-body text-ink focus:outline focus:outline-2 focus:outline-primary';

function CriterionRow({
  criterion,
  draft,
  showError,
  onChange,
}: {
  criterion: Criterion;
  draft: ScoreDraft;
  showError: boolean;
  onChange: (draft: ScoreDraft) => void;
}) {
  const scoreId = `criterion-${criterion.id}-score`;
  const noteId = `criterion-${criterion.id}-note`;
  const problem = showError ? scoreProblem(draft.score, criterion.max_points) : '';

  return (
    <li className="flex flex-col gap-3 border-t border-line py-4 first:border-t-0 first:pt-0 sm:flex-row sm:items-start sm:gap-6">
      <div className="flex-1">
        <label htmlFor={scoreId} className="m-0 block text-body font-semibold text-ink">
          {criterion.position}. {criterion.text}
        </label>
        {criterion.detail && (
          <p className="m-0 mt-0.5 text-meta text-ink-meta">{criterion.detail}</p>
        )}
        <label htmlFor={noteId} className="sr-only">
          Note on {criterion.text} (optional)
        </label>
        <input
          id={noteId}
          type="text"
          value={draft.note}
          maxLength={1000}
          placeholder="Note (optional)"
          onChange={(event) => onChange({ ...draft, note: event.target.value })}
          className={`mt-2 h-btn-sm border-line ${FIELD}`}
        />
      </div>
      <div className="sm:w-[132px]">
        <div className="flex items-center gap-2">
          <input
            id={scoreId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={draft.score}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${scoreId}-error` : undefined}
            onChange={(event) => onChange({ ...draft, score: event.target.value })}
            className={`h-btn w-[64px] text-center ${FIELD} ${
              problem ? 'border-status-overdue-text' : 'border-line'
            }`}
          />
          <span className="whitespace-nowrap text-body text-ink-meta">
            / {criterion.max_points}
          </span>
        </div>
        {problem && (
          <p id={`${scoreId}-error`} className="m-0 mt-1 text-meta text-status-overdue-text">
            {problem}
          </p>
        )}
      </div>
    </li>
  );
}

export function ReviewForm({
  versionId,
  criteria,
  onReviewed,
  autoFocus = false,
}: {
  versionId: number;
  criteria: Criterion[];
  onReviewed: (submission: Submission) => void;
  // Opened from the queue: start in the first score box so the reviewer can type straight away.
  autoFocus?: boolean;
}) {
  const [drafts, setDrafts] = useState(() => emptyDrafts(criteria));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<Decision | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const focusScore = (criterion: Criterion | undefined) =>
    criterion && document.getElementById(`criterion-${criterion.id}-score`)?.focus();

  useEffect(() => {
    if (autoFocus) focusScore(criteria[0]);
    // Only when the form first appears, not on every change to the criteria list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus]);

  // Esc inside one of this form's fields gives the keys back to the page.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const field = event.target as HTMLElement;
      if (event.key !== 'Escape' || !isTypingTarget(field)) return;
      if (!formRef.current?.contains(field)) return;
      field.blur();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const reasonWritten = hasReason(reason);
  const reasonHintId = `review-reason-hint-${versionId}`;

  async function decide(decision: Decision) {
    setChecked(true);
    if (decision === 'changes_requested' && !reasonWritten) {
      setError(REASON_REQUIRED);
      return;
    }
    const input = buildReview(decision, criteria, drafts, reason);
    if (input === null) {
      setError('Score every criterion first.');
      focusScore(criteria.find((c) => scoreProblem(drafts[c.id]?.score ?? '', c.max_points)));
      return;
    }
    setBusy(decision);
    setError('');
    try {
      onReviewed(await postReview(versionId, input));
    } catch (failure) {
      setError(reviewFailure(failure));
    } finally {
      setBusy(null);
    }
  }

  // r with no reason yet opens the reason box; with one written it sends the request.
  function requestChanges() {
    if (!reason.trim()) {
      reasonRef.current?.focus();
      return;
    }
    decide('changes_requested');
  }

  useShortcuts({ a: () => decide('approved'), r: requestChanges }, busy === null);

  return (
    <Card className="!p-5">
      <form
        ref={formRef}
        aria-labelledby={`review-form-${versionId}`}
        noValidate
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h4 id={`review-form-${versionId}`} className="m-0 text-card-title text-ink">
            Your review
          </h4>
          {criteria.length > 0 && (
            <p className="m-0 text-body font-semibold text-ink" aria-live="polite">
              {reviewScoreLabel(runningScores(criteria, drafts))}
            </p>
          )}
        </div>

        {criteria.length === 0 ? (
          <p className="m-0 mt-3 text-body text-ink-body">
            This assignment has no criteria to score.
          </p>
        ) : (
          <ol className="m-0 mt-4 list-none p-0">
            {criteria.map((criterion) => (
              <CriterionRow
                key={criterion.id}
                criterion={criterion}
                draft={drafts[criterion.id] ?? { score: '', note: '' }}
                showError={checked}
                onChange={(draft) =>
                  setDrafts((previous) => ({ ...previous, [criterion.id]: draft }))
                }
              />
            ))}
          </ol>
        )}

        <label htmlFor="review-reason" className="mt-5 block">
          <span className="block text-meta font-semibold text-ink">
            Reason (needed to request changes)
          </span>
          <textarea
            id="review-reason"
            ref={reasonRef}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
            maxLength={4000}
            className="mt-1.5 w-full rounded-md border border-line bg-surface p-3 text-body text-ink focus:outline focus:outline-2 focus:outline-primary"
          />
        </label>

        {error && (
          <p role="alert" className="m-0 mt-2 text-meta text-status-overdue-text">
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button"
            loading={busy === 'approved'}
            disabled={busy !== null}
            aria-keyshortcuts="a"
            onClick={() => decide('approved')}
          >
            Approve
            <Kbd>a</Kbd>
          </Button>
          <Button
            type="button"
            variant="secondary"
            loading={busy === 'changes_requested'}
            disabled={busy !== null || !reasonWritten}
            aria-describedby={reasonWritten ? undefined : reasonHintId}
            aria-keyshortcuts="r"
            onClick={() => decide('changes_requested')}
          >
            Request changes
            <Kbd>r</Kbd>
          </Button>
        </div>
        <p 
          id={reasonHintId} 
          className="m-0 mt-2 flex flex-wrap items-center gap-1 text-meta text-ink-meta">
          <Kbd spoken>Esc</Kbd> leaves a box. Then <Kbd spoken>a</Kbd> approves, or{' '}
          <Kbd spoken>r</Kbd> goes to the reason and, once it is written, requests changes.
        </p>
      </form>
    </Card>
  );
}
